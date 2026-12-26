/**
 * 翻译主界面：翻译请求、历史记录与 Quick/桌面模式交互。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, MoreMenu, SettingsGear } from '../ui/index.jsx'
import { SettingsDialog } from './SettingsDialog.jsx'
import { pkIcon } from '@enest/plugin-kit/icons'

const api = window.enest || window.zapi
const KEY = 'translate_history_v2'
const LANGS = {
  auto: '自动检测',
  'zh-CN': '中文',
  en: '英语',
  ja: '日语',
  ko: '韩语',
  fr: '法语',
  de: '德语',
  es: '西班牙语',
  ru: '俄语',
}
const LANG_OPTIONS = Object.entries(LANGS).map(([value, label]) => ({ value, label }))
const LANG_OPTIONS_NO_AUTO = LANG_OPTIONS.filter((o) => o.value !== 'auto')
const ENGINE_OPTIONS = [
  { value: 'auto', label: '自动引擎' },
  { value: 'google', label: 'Google' },
  { value: 'mymemory', label: 'MyMemory' },
]
const ENGINE_TAG = { google: 'Google', mymemory: 'MyMemory', local: '相同语言' }

/* ── 网络请求逻辑（原样复用，未改动） ── */
async function fetchJSON(url, label) {
  if (!api?.net?.fetch) throw Error('网络接口不可用')
  const res = await api.net.fetch({ url, method: 'GET', timeoutMs: 10000 })
  if (res.status < 200 || res.status >= 300)
    throw Error(`${label} HTTP ${res.status}`)
  try {
    return JSON.parse(res.body)
  } catch {
    throw Error(`${label} 返回了无法解析的内容`)
  }
}

async function google(q, src, tgt) {
  const data = await fetchJSON(
    'https://translate.googleapis.com/translate_a/single?client=gtx&sl=' +
      encodeURIComponent(src) +
      '&tl=' +
      encodeURIComponent(tgt) +
      '&dt=t&q=' +
      encodeURIComponent(q),
    'Google',
  )
  if (!Array.isArray(data?.[0])) throw Error('Google 响应格式异常')
  const text = data[0]
    .filter((s) => Array.isArray(s) && typeof s[0] === 'string')
    .map((s) => s[0])
    .join('')
  if (!text) throw Error('Google 没有返回译文')
  return {
    text,
    detected: typeof data[2] === 'string' ? data[2] : '',
    engine: 'google',
  }
}

async function mymemory(q, src, tgt) {
  if (src === 'auto') throw Error('MyMemory 需要手动选择源语言')
  if (new TextEncoder().encode(q).length > 500)
    throw Error('MyMemory 单次最多支持 500 字节，请缩短原文或选择 Google')
  const data = await fetchJSON(
    'https://api.mymemory.translated.net/get?q=' +
      encodeURIComponent(q) +
      '&langpair=' +
      encodeURIComponent(src + '|' + tgt),
    'MyMemory',
  )
  const text = data?.responseData?.translatedText
  if (
    typeof text !== 'string' ||
    !text ||
    /^(MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID )/i.test(text)
  )
    throw Error(text || 'MyMemory 没有返回译文')
  return { text, detected: src, engine: 'mymemory' }
}

async function translate(q, src, tgt, engine, isCurrent) {
  if (engine === 'google') return google(q, src, tgt)
  if (engine === 'mymemory') return mymemory(q, src, tgt)
  try {
    return await google(q, src, tgt)
  } catch (e) {
    if (!isCurrent() || String(e.message).includes('permission denied')) throw e
    if (src === 'auto')
      throw Error('Google 暂时不可用。请选择源语言后，可使用 MyMemory 重试。')
    // 降级到 MyMemory 是用户看不到的决策：记一条便于判断 Google 是暂时抖动还是持续不可用。
    try {
      void Promise.resolve(api?.log?.write?.({ level: 'info', source: 'engine', message: `Google 不可用，已降级 MyMemory：${e?.message || e}` }))?.catch?.(() => {})
    } catch { /* 旧宿主无日志桥 */ }
    return mymemory(q, src, tgt)
  }
}

/* —— 智能目标语言：auto 检测出源语言与目标相同时，翻向对向语言（中↔英、其他→中）—— */
const OPPOSITE = {
  'zh-CN': 'en',
  en: 'zh-CN',
}
function pickTarget(detected, tgt) {
  if (!detected || detected !== tgt) return tgt
  return OPPOSITE[tgt] || 'zh-CN'
}

/* —— 空结果对象（等价原 result 为 null 的展示态） —— */
const IDLE = {
  text: '译文会显示在这里',
  cls: 'placeholder',
  engineTag: '',
  detected: '',
}

export function App() {
  const kitRef = useRef(null)
  const inputRef = useRef(null)
  const historyToggleRef = useRef(null)
  const historyCloseRef = useRef(null)

  const [input, setInput] = useState('')
  const [src, setSrc] = useState('auto')
  const [tgt, setTgt] = useState('zh-CN')
  const [engine, setEngine] = useState('auto')
  const [result, setResult] = useState(null)
  const [output, setOutput] = useState(IDLE)
  const [busy, setBusy] = useState(false)
  const [hint, setHint] = useState('')
  const [history, setHistory] = useState([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyFilter, setHistoryFilter] = useState('all')
  const [historyQuery, setHistoryQuery] = useState('')
  const [historyError, setHistoryError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [settings, setSettings] = useState({
    srcLang: 'auto',
    tgtLang: 'zh-CN',
    engine: 'auto',
    autoTranslate: false,
    resultFontSize: 18,
  })
  const [settingsOpen, setSettingsOpen] = useState(false)
  /* 导出文本原本带 .shell-only（quick 隐藏）；收进 ⋯ 后按模式决定是否给出该项 */
  const [quickMode, setQuickMode] = useState(
    () => (api?.getLaunchMode?.() || new URLSearchParams(location.search).get('mode')) === 'quick',
  )

  /* —— ref 桥接的命令式状态 —— */
  const stateRef = useRef({})
  const initializedRef = useRef(Promise.resolve())
  const composing = useRef(false)
  const queryValueRef = useRef(input)
  const srcRef = useRef(src); srcRef.current = src
  const tgtRef = useRef(tgt); tgtRef.current = tgt
  const engineRef = useRef(engine); engineRef.current = engine
  const resultRef = useRef(result); resultRef.current = result
  const historyRef = useRef(history); historyRef.current = history
  const loadedRef = useRef(loaded); loadedRef.current = loaded
  const detectedRef = useRef('')
  const requestRef = useRef(0)
  const timerRef = useRef(0)
  const preferenceQueueRef = useRef(Promise.resolve())
  const autoTranslateRef = useRef(false)

  const invalidate = useCallback(() => {
    requestRef.current++
    clearTimeout(timerRef.current)
    setBusy(false)
    setHint('')
  }, [])

  const syncButtons = useCallback(() => {
    // copy/copy-both/favorite/export-current 的 disabled 由渲染表达式给出，这里只同步收藏文案
  }, [])

  const clear = useCallback(() => {
    invalidate()
    setInput('')
    queryValueRef.current = ''
    kitRef.current?.setQuery('')
    setResult(null)
    detectedRef.current = ''
    setOutput(IDLE)
    syncButtons()
  }, [invalidate, syncButtons])

  const inputChanged = useCallback((updateHost = true) => {
    invalidate()
    detectedRef.current = ''
    setResult(null)
    if (composing.current) {
      setOutput(IDLE)
      return
    }
    const hasText = Boolean(queryValueRef.current.trim())
    const translateAutomatically = hasText && !autoTranslateRef.current
    setOutput(hasText ? { ...IDLE, text: translateAutomatically ? '正在准备翻译…' : '按 Enter 开始翻译' } : IDLE)
    syncButtons()
    if (updateHost) kitRef.current?.setQuery(queryValueRef.current)
    // 即时翻译：停 350ms 自动联网翻译（防抖；autoTranslate 设置为暂停开关）
    if (translateAutomatically)
      timerRef.current = setTimeout(() => stateRef.current.run?.(true), 350)
  }, [invalidate, syncButtons])

  const saveHistory = useCallback(async (rows) => {
    if (!loadedRef.current) return
    try {
      await kitRef.current?.save(KEY, { version: 2, history: rows })
    } catch (e) {
      kitRef.current?.toast('历史保存失败：' + e.message, 'error')
    }
  }, [])

  /* ── 翻译主流程（等价原 run） ── */
  const run = useCallback(async (automatic = false) => {
    const id = ++requestRef.current
    clearTimeout(timerRef.current)
    await initializedRef.current
    if (id !== requestRef.current || composing.current) return
    if (automatic && autoTranslateRef.current) {
      setOutput({ ...IDLE, text: '按 Enter 开始翻译' })
      return
    }
    const source = queryValueRef.current.trim()
    if (!source) {
      stateRef.current.clear?.()
      return
    }
    const srcV = srcRef.current
    const tgtV = tgtRef.current
    const engineV = engineRef.current
    const request = target => translate(source, srcV, target, engineV, () => id === requestRef.current)
    setResult(null)
    setHint('')
    setBusy(true)
    setOutput({ text: '', cls: 'placeholder busy', engineTag: '', detected: '' })
    try {
      let translated =
        srcV === tgtV
          ? { text: source, detected: srcV, engine: 'local' }
          : await request(tgtV)
      /* auto 检测到源语言与目标相同（如目标默认中文、输入的也是中文）时，
         自动改译对向语言；手动选定源语言时尊重用户选择，原样返回。 */
      let effectiveTgt = tgtV
      if (id !== requestRef.current) return
      if (srcV === 'auto' && translated.detected && translated.detected === tgtV) {
        effectiveTgt = pickTarget(translated.detected, tgtV)
        translated = await request(effectiveTgt)
      }
      if (id !== requestRef.current) return
      detectedRef.current = translated.detected
      const prev = historyRef.current.find(
        (h) => h.source === source && h.src === srcV && h.tgt === effectiveTgt,
      )
      const entry = {
        id: prev?.id || crypto.randomUUID(),
        source,
        text: translated.text,
        src: srcV,
        tgt: effectiveTgt,
        detected: translated.detected,
        engine: translated.engine,
        ts: Date.now(),
        starred: prev?.starred || false,
      }
      let rows = [entry, ...historyRef.current.filter((h) => h.id !== entry.id)]
      let unstarred = 0
      rows = rows.filter((h) => h.starred || ++unstarred <= 300)
      setHistory(rows)
      setResult(entry)
      /* 换向后同步 UI 上的目标语言选择，让「识别为 X → Y」与实际翻译方向一致 */
      if (effectiveTgt !== tgtV) setTgt(effectiveTgt)
      setOutput({
        text: entry.text,
        cls: '',
        engineTag: ENGINE_TAG[entry.engine] || '',
        detected: detectedRef.current ? '识别为 ' + (LANGS[detectedRef.current] || detectedRef.current) : '',
      })
      void saveHistory(rows)
    } catch (e) {
      if (id !== requestRef.current) return
      setResult(null)
      setOutput({ text: '翻译失败：' + e.message, cls: 'error', engineTag: '', detected: '' })
      setHint('调整语言或引擎后重试')
    } finally {
      if (id === requestRef.current) setBusy(false)
    }
  }, [saveHistory])

  /* next：调用方刚 setState 的新值。React 批处理下 ref 要到下一次渲染才更新，而 kit.setPref 会
     同步触发 onSettings → applyPrefs()，读到过期 ref 就会把刚选的语言写回旧值并立刻回滚。 */
  const savePrefs = useCallback((next = {}) => {
    const prefs = { srcLang: srcRef.current, tgtLang: tgtRef.current, engine: engineRef.current, ...next }
    if (kitRef.current) Object.assign(kitRef.current.settings, prefs)
    preferenceQueueRef.current = preferenceQueueRef.current
      .catch(() => {})
      .then(async () => {
        for (const [key, value] of Object.entries(prefs))
          await kitRef.current?.setPref(key, value)
      })
      .catch((e) => kitRef.current?.toast('偏好保存失败：' + e.message, 'error'))
  }, [])

  const changeDirection = useCallback(({ rerun = true, ...next } = {}) => {
    invalidate()
    setResult(null)
    syncButtons()
    savePrefs(next)
    if (!queryValueRef.current.trim()) return
    if (rerun && !autoTranslateRef.current) void run()
    else setOutput({ ...IDLE, text: '按 Enter 开始翻译' })
  }, [invalidate, savePrefs, run, syncButtons])

  /* —— 语言快捷 chips：当前目标语言高亮；原文即该语言时禁用 —— */
  const chipState = (lang) => ({
    active: lang === tgt,
    disabled: lang === src,
    title: lang === src ? '与源语言相同' : `译为${LANGS[lang]}`,
  })

  const recall = useCallback((id) => {
    const h = historyRef.current.find((h) => h.id === id)
    if (!h) return
    invalidate()
    setResult(h)
    detectedRef.current = h.detected || ''
    setInput(h.source)
    queryValueRef.current = h.source
    kitRef.current?.setQuery(h.source)
    setSrc(h.src)
    setTgt(h.tgt)
    setOutput({
      text: h.text,
      cls: '',
      engineTag: h.engine === 'google' ? 'Google' : h.engine === 'mymemory' ? 'MyMemory' : '本地',
      detected: detectedRef.current ? '识别为 ' + (LANGS[detectedRef.current] || detectedRef.current) : '',
    })
    setHistoryOpen(false)
    syncButtons()
  }, [invalidate, syncButtons])

  /* ── 设置驱动的语言/引擎/字号（等价原 applyPrefs） ── */
  const applyPrefs = useCallback((key) => {
    const kit = kitRef.current
    if (!kit) return
    if ((!key || key === 'srcLang') && LANGS[kit.settings.srcLang]) {
      srcRef.current = kit.settings.srcLang
      setSrc(srcRef.current)
    }
    if ((!key || key === 'tgtLang') && kit.settings.tgtLang !== 'auto' && LANGS[kit.settings.tgtLang]) {
      tgtRef.current = kit.settings.tgtLang
      setTgt(tgtRef.current)
    }
    if ((!key || key === 'engine') && ['auto', 'google', 'mymemory'].includes(kit.settings.engine)) {
      engineRef.current = kit.settings.engine
      setEngine(engineRef.current)
    }
    document.documentElement.style.setProperty(
      '--translation-font',
      Math.max(14, Math.min(24, Number(kit.settings.resultFontSize) || 18)) + 'px',
    )
  }, [])

  /* ── 宿主适配器（latest-ref 桥接，PluginKit.create 仅一次） ── */
  /* 注意：inputChanged 必须挂进 stateRef——onQuery/onEnter 走
     stateRef.current.inputChanged 调用；此前整对象替换漏掉它，
     导致 quick 顶部输入框打字永远不触发防抖翻译。 */
  stateRef.current = { run, clear, inputChanged }

  /* 首帧前同步 data-mode：旧版由 kit 同步脚本在渲染前设置 html[data-mode]，
     React 挂载晚于该时序会丢掉首帧的 quick/shell 网格切换 */
  useEffect(() => {
    const mode = new URLSearchParams(location.search).get('mode')
    if (mode && !document.documentElement.dataset.mode) {
      document.documentElement.dataset.mode = mode === 'quick' ? 'quick' : 'shell'
    }
  }, [])

  useEffect(() => {
    const kit = PluginKit.create({
      title: '翻译',
      quickPlaceholder: '输入要翻译的文字 · Enter 翻译',
      height: 510,
      prefs: true,
      defaults: {
        srcLang: 'auto',
        tgtLang: 'zh-CN',
        engine: 'auto',
        autoTranslate: false,
        resultFontSize: 18,
      },
      onQuery: (value) => {
        const text = String(value).slice(0, 10000)
        setInput(text)
        queryValueRef.current = text // setState 未 flush 前后续读取必须拿到最新值
        stateRef.current.inputChanged?.(false)
      },
      onAction: (action) => {
        if (action === 'submit') void stateRef.current.run?.()
        if (action === 'clear') stateRef.current.clear?.()
      },
    })
    kitRef.current = kit
    setQuickMode(kit.mode === 'quick')
    autoTranslateRef.current = !!kit.settings.autoTranslate

    let alive = true
    initializedRef.current = (async () => {
      try {
        await kit.ready
        if (!alive) return
        renderChipsRef.current?.()
        setSettings({ ...kit.settings })
        const migrated = await kit.load('translate_prefs_v2_migrated', false)
        if (!migrated) {
          const old = {
            srcLang: await kit.load('srcLang', null),
            tgtLang: await kit.load('tgtLang', null),
            engine: await kit.load('engine', null),
          }
          /* 迁移写入失败不阻塞初始化（无宿主存储时 save 会 reject） */
          await kit.save('translate_prefs_v1_backup', old).catch(() => {})
          for (const [key, value] of Object.entries(old)) {
            if (
              value &&
              (key === 'engine'
                ? ['auto', 'google', 'mymemory'].includes(value)
                : LANGS[value] && (key !== 'tgtLang' || value !== 'auto'))
            ) {
              await kit.setPref(key, value)
            }
          }
          await kit.save('translate_prefs_v2_migrated', true).catch(() => {})
        }
        applyPrefs()
        const saved = await kit.load(KEY, { version: 2, history: [] })
        if (!alive) return
        if (saved.version !== 2 || !Array.isArray(saved.history))
          throw Error('翻译历史格式异常，原数据已保留')
        historyRef.current = saved.history.filter(
          (row) => row && typeof row.source === 'string' && typeof row.text === 'string' && typeof row.id === 'string',
        )
        loadedRef.current = true
        setHistory(historyRef.current)
        setLoaded(true)
      } catch (e) {
        if (!alive) return
        setHistoryError(e.message)
        kitRef.current?.toast(e.message, 'error')
      }
    })()
    return () => {
      alive = false
      requestRef.current++
      clearTimeout(timerRef.current)
      kit.destroy()
    }
  }, [applyPrefs])

  /* onSettings：设置变化即时生效（等价原 kit.onSettings） */
  useEffect(() => {
    const kit = kitRef.current
    if (!kit) return
    kit.onSettings((_settings, key) => {
      autoTranslateRef.current = !!kit.settings.autoTranslate
      setSettings({ ...kit.settings })
      const changed =
        (key === 'srcLang' && srcRef.current !== kit.settings.srcLang) ||
        (key === 'tgtLang' && tgtRef.current !== kit.settings.tgtLang) ||
        (key === 'engine' && engineRef.current !== kit.settings.engine)
      applyPrefs(key)
      if (key === 'autoTranslate' && autoTranslateRef.current && !resultRef.current) {
        inputChanged(false)
      }
      if (loadedRef.current && changed) {
        invalidate()
        detectedRef.current = ''
        setResult(null)
        setOutput(queryValueRef.current.trim() ? { ...IDLE, text: '按 Enter 开始翻译' } : IDLE)
        syncButtons()
      }
    })
    kit.onMode((next) => { setQuickMode(next === 'quick'); syncButtons() })
  }, [applyPrefs, invalidate, syncButtons, inputChanged])

  /* api.onEnter：快捷面板带入文本（等价原逻辑） */
  useEffect(() => {
    const offEnter = api?.onEnter?.(({ payload }) => {
      const text =
        typeof payload === 'string'
          ? payload
          : payload?.type === 'text'
            ? payload.text
            : ''
      if (text) {
        setInput(text.slice(0, 10000))
        queryValueRef.current = text.slice(0, 10000)
        stateRef.current.inputChanged?.()
        if (!autoTranslateRef.current) void stateRef.current.run?.(true)
      }
    })
    const offClose = api?.onBeforeClose?.(async () => {
      invalidate()
      await initializedRef.current
      return preferenceQueueRef.current
    })
    return () => { offEnter?.(); offClose?.() }
  }, [invalidate])

  /* —— 派生：历史过滤与按钮可用态 —— */
  const historySearch = quickMode ? '' : historyQuery.trim().toLowerCase()
  const historyRows = history.filter(
    (h) =>
      (historyFilter !== 'starred' || h.starred) &&
      `${h.source} ${h.text}`
        .toLowerCase()
        .includes(historySearch),
  )
  const historyEmptyTitle = historyError ? '无法读取翻译历史' : !loaded ? '正在读取翻译历史…' :
    !history.length ? '暂无翻译记录' : historySearch ? '没有匹配的记录' : '暂无收藏'
  const historyEmptyHint = historyError || (!loaded ? '' : !history.length ? '' :
    historySearch ? '试试更短的关键词。' : '收藏一条译文后，就能在这里找到。')
  const hasResult = !!result
  const starred = hasResult && !!history.find((h) => h.id === result.id)?.starred
  const bilingual = () => (result ? result.source + '\n\n' + result.text : '')

  const paste = async () => {
    const previous = queryValueRef.current
    try {
      const text = await api.clipboard.readText()
      if (previous !== queryValueRef.current || composing.current) return
      const clipped = String(text || '').slice(0, 10000)
      setInput(clipped)
      queryValueRef.current = clipped
      inputChanged()
      inputRef.current?.focus()
    } catch (e) {
      kitRef.current?.toast(e.message, 'error')
    }
  }

  const swap = () => {
    const srcV = src === 'auto' ? detectedRef.current : src
    if (!srcV || !LANGS[srcV]) {
      kitRef.current?.toast('先翻译一次以检测源语言')
      return
    }
    setSrc(tgt)
    setTgt(srcV)
    if (result) {
      setInput(result.text)
      queryValueRef.current = result.text
      kitRef.current?.setQuery(result.text)
    }
    detectedRef.current = ''
    changeDirection({ srcLang: tgt, tgtLang: srcV })
  }

  /* renderLangChips 在原版是命令式刷新；React 下 chips 由渲染派生，保留空实现兼容初始化调用 */
  const renderChipsRef = useRef(null)
  renderChipsRef.current = () => {}

  const showHistory = () => {
    setHistoryOpen(true)
    requestAnimationFrame(() => historyCloseRef.current?.focus())
  }
  const closeHistory = () => {
    setHistoryOpen(false)
    requestAnimationFrame(() => historyToggleRef.current?.focus())
  }

  return (
    <div className="app">
      <main className="workspace" data-history-open={historyOpen || undefined}>
        <section className="translator">
          <div className="language-bar">
            {/* 原生 select + plugin-kit upgradeSelects 自动升级（复刻原版机制，内容自适应宽） */}
            <select id="src" className="lang-pick" aria-label="源语言" value={src}
              onChange={(e) => { setSrc(e.target.value); changeDirection({ srcLang: e.target.value }) }}>
              {LANG_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <button id="swap" aria-label="交换语言" title="交换语言" onClick={swap}
              dangerouslySetInnerHTML={{ __html: pkIcon('convert') }} />
            <select id="tgt" className="lang-pick" aria-label="目标语言" value={tgt}
              onChange={(e) => { setTgt(e.target.value); changeDirection({ tgtLang: e.target.value }) }}>
              {LANG_OPTIONS_NO_AUTO.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <div className="common">
              {['zh-CN', 'en', 'ja', 'ko', 'fr'].map((lang) => {
                const st = chipState(lang)
                return (
                  <button
                    key={lang} data-lang={lang}
                    className={st.active ? 'active' : undefined}
                    disabled={st.disabled} title={st.title}
                    onClick={() => { setTgt(lang); changeDirection({ tgtLang: lang }) }}
                  >{lang === 'zh-CN' ? '中' : lang === 'en' ? '英' : lang === 'ja' ? '日' : lang === 'ko' ? '韩' : '法'}</button>
                )
              })}
            </div>
            <span className="spacer"></span>
            <select id="engine" aria-label="翻译引擎" value={engine}
              onChange={(e) => { setEngine(e.target.value); changeDirection({ engine: e.target.value }) }}>
              {ENGINE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <div className="panes">
            <section className="pane">
              <div className="pane-label">
                <span>原文</span>
                <div className="input-tools">
                  <button id="paste" onClick={paste}>粘贴</button>
                  <button id="clear" className="pk-iconbtn pk-iconbtn--sm" data-tone="danger"
                    aria-label="清空" title="清空" onClick={clear}
                    dangerouslySetInnerHTML={{ __html: pkIcon('trash') }} />
                </div>
              </div>
              <textarea
                id="input" ref={inputRef}
                spellCheck="false"
                placeholder={settings.autoTranslate ? '输入或粘贴文本，按 Enter 翻译' : '输入或粘贴文本，停顿后自动翻译'}
                aria-label="待翻译文本"
                maxLength="10000"
                value={input}
                onCompositionStart={() => {
                  composing.current = true
                  inputChanged(false)
                }}
                onCompositionEnd={event => {
                  composing.current = false
                  queryValueRef.current = event.currentTarget.value
                  inputChanged()
                }}
                onChange={event => {
                  setInput(event.target.value)
                  if (composing.current || event.nativeEvent.isComposing) return
                  queryValueRef.current = event.target.value
                  inputChanged()
                }}
                onKeyDown={(e) => {
                  if (
                    e.key === 'Enter' &&
                    !e.shiftKey &&
                    !e.metaKey &&
                    !e.ctrlKey &&
                    !e.altKey &&
                    !composing.current && !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault()
                    void run()
                  }
                }}
              />
              <div className="pane-bottom">
                <span className="counter" id="counter">{input.length} / 10000</span>
                <span className="spacer"></span>
                <span id="detected">{output.detected}</span>
                <Button id="translate" variant="primary" size="sm" title="立即翻译（Enter）"
                  disabled={busy || !input.trim()} onClick={() => void run()}>翻译</Button>
              </div>
            </section>
            <section className="pane">
              <div className="pane-label translation-head">
                <span>译文</span><span id="engine-tag">{output.engineTag}</span>
                <div className="translation-tools pk-float-tools" role="group" aria-label="翻译工具">
                  <button id="history-toggle" ref={historyToggleRef} type="button" className="pk-btn pk-btn-ghost pk-btn-sm"
                    aria-controls="history" aria-expanded={historyOpen} onClick={historyOpen ? closeHistory : showHistory}>历史</button>
                  <SettingsGear className="pk-set-inline" onClick={() => setSettingsOpen(true)} />
                </div>
              </div>
              <div id="output" role="status" aria-live="polite" className={output.cls} tabIndex={0}>
                {output.text}
              </div>
              <div className="pane-bottom">
                <div className="output-row" id="output-state" hidden={!busy}>
                  <span className="dot blink" aria-hidden="true"></span>
                  <span className="busy-text" id="output-state-text">正在获取译文…</span>
                </div>
                <button id="copy" className="pk-iconbtn pk-iconbtn--sm" aria-label="复制译文" title="复制译文" disabled={!hasResult}
                  onClick={() => hasResult && kitRef.current?.copy(result.text).catch((e) => kitRef.current?.toast(e.message, 'error'))}
                  dangerouslySetInnerHTML={{ __html: pkIcon('copy', 14) }} />
                <span className="spacer"></span>
                <MoreMenu
                  ariaLabel="译文操作"
                  items={[
                    { key: 'favorite', label: starred ? '★ 已收藏' : '☆ 收藏', disabled: !hasResult, onSelect: () => {
                      if (!result) return
                      setHistory((rows) => {
                        const next = rows.map((h) => h.id === result.id ? { ...h, starred: !h.starred } : h)
                        void saveHistory(next)
                        return next
                      })
                      syncButtons()
                    } },
                    { key: 'copy-both', label: '复制双语', disabled: !hasResult, onSelect: () => hasResult && kitRef.current?.copy(bilingual()).catch((e) => kitRef.current?.toast(e.message, 'error')) },
                    ...(quickMode ? [] : [{ key: 'export-current', label: '导出文本', disabled: !hasResult, onSelect: () => kitRef.current?.saveText('翻译结果.txt', bilingual()).catch((e) => kitRef.current?.toast(e.message, 'error')) }]),
                  ]}
                />
              </div>
            </section>
          </div>
          <div className="actions">
            <span className="hint" id="hint">{hint || `${settings.autoTranslate ? '仅手动翻译' : '输入即翻译'} · Enter 翻译 · Shift+Enter 换行`}</span>
          </div>
        </section>
        <aside className="history" id="history" aria-label="翻译历史">
          <div className="history-head">
            <button data-history="all" className={historyFilter === 'all' ? 'active' : undefined}
              aria-pressed={historyFilter === 'all'} onClick={() => setHistoryFilter('all')}>最近翻译</button>
            <button data-history="starred" className={historyFilter === 'starred' ? 'active' : undefined}
              aria-pressed={historyFilter === 'starred'} onClick={() => setHistoryFilter('starred')}>收藏</button>
            <span className="history-spacer"></span>
            <MoreMenu ariaLabel="翻译历史操作" buttonClassName="pk-btn-sm" items={[
              { key: 'export-history', label: '导出历史', disabled: !history.length, onSelect: () => kitRef.current?.saveText('翻译历史.json', JSON.stringify({ version: 2, history }, null, 2)).catch((e) => kitRef.current?.toast(e.message, 'error')) },
              { key: 'clear-history', label: '清空未收藏', danger: true, disabled: !history.some((record) => !record.starred), onSelect: () => {
                if (!confirm('清空所有未收藏的翻译历史？')) return
                setHistory((rows) => {
                  const next = rows.filter((record) => record.starred)
                  void saveHistory(next)
                  return next
                })
              } },
            ]} />
            <button id="close-history" ref={historyCloseRef} type="button" aria-label="关闭历史面板" onClick={closeHistory}>×</button>
          </div>
          <div className="history-search shell-only">
            <input
              id="history-search" type="search"
              placeholder="搜索原文或译文"
              aria-label="搜索翻译历史"
              value={historyQuery}
              onChange={(e) => setHistoryQuery(e.target.value)}
            />
          </div>
          <div id="history-list">
            {historyRows.length === 0 ? (
              <div className="pk-empty-state">
                <strong className="pk-empty-title">{historyEmptyTitle}</strong>
                {historyEmptyHint && <p className="pk-empty-hint">{historyEmptyHint}</p>}
                {historySearch && history.length > 0 && <button type="button" className="pk-iconbtn pk-iconbtn--sm"
                  aria-label="清除搜索" title="清除搜索" onClick={() => setHistoryQuery('')}
                  dangerouslySetInnerHTML={{ __html: pkIcon('close') }} />}
              </div>
            ) : (
              historyRows.map((h) => (
                <article key={h.id} className="entry" data-id={h.id} tabIndex={0}
                  onClick={(e) => {
                    if (e.target.closest('[data-star]')) {
                      setHistory((rows) => {
                        const next = rows.map((x) => x.id === h.id ? { ...x, starred: !x.starred } : x)
                        void saveHistory(next)
                        return next
                      })
                      return
                    }
                    if (e.target.closest('[data-delete]')) {
                      setHistory((rows) => {
                        const next = rows.filter((x) => x.id !== h.id)
                        void saveHistory(next)
                        return next
                      })
                      return
                    }
                    recall(h.id)
                  }}
                  onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) recall(h.id) }}
                >
                  <div className="entry-source">{h.source}</div>
                  <div className="entry-result">{h.text}</div>
                  <div className="entry-meta">
                    <span>{LANGS[h.src] || h.src} → {LANGS[h.tgt] || h.tgt} · {new Date(h.ts).toLocaleDateString()}</span>
                    <button data-star={h.id} aria-label={h.starred ? '取消收藏' : '收藏'}>{h.starred ? '★' : '☆'}</button>
                    <button data-delete={h.id} aria-label="删除历史">×</button>
                  </div>
                </article>
              ))
            )}
          </div>
        </aside>
      </main>
      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onChange={(key, value) => {
          setSettings((prev) => ({ ...prev, [key]: value }))
          kitRef.current?.setPref(key, value)
        }}
      />
    </div>
  )
}
