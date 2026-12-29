import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { logWarn, errorText } from '@enest/plugin-kit/log'
import { call, saveHistoryEntry, loadSettings, saveSettings, SETTINGS_DEFAULTS } from '../js/api.js'
import { notifyError } from '../js/notify.js'

const MIN_FONT = 12
const MAX_FONT = 28
const EDGE_PX = 36            // 鼠标贴边判定宽度
const AUTO_HIDE_MS = 1600     // 侧栏自动收起延时

/**
 * 沉浸式文字阅读器：
 * - 排版：字号/行距/段距/版心宽度/底色（纸张/纯白/护眼/夜间）全部实时生效
 * - ⌘/Ctrl+滚轮调字号；Esc 退出；←/→ 切章
 * - 左缘悬停→目录大纲栏；右缘悬停→功能栏；离开自动收起；可 pin 常驻
 * - 滚动位置持久化为阅读进度
 */
export function ReaderPage({ params, onExit }) {
  const { sourceKey, bookId } = params
  const info = params.info ?? null
  const chapters = useMemo(() => info?.chapters ?? [], [info])

  const [chId, setChId] = useState(params.chId)
  const [chTitle, setChTitle] = useState(params.chTitle ?? '')
  const [paragraphs, setParagraphs] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [progressPct, setProgressPct] = useState(0)
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [outlinePinned, setOutlinePinned] = useState(false)
  const [toolsPinned, setToolsPinned] = useState(false)
  const [chapterCached, setChapterCached] = useState(false)
  const [chapterCaching, setChapterCaching] = useState(false)
  const [settings, setSettings] = useState(SETTINGS_DEFAULTS)
  const [settingsReady, setSettingsReady] = useState(false)

  useEffect(() => { void loadSettings().then(setSettings).catch(() => {}).finally(() => setSettingsReady(true)) }, [])

  const scrollRef = useRef(null)
  const requestRef = useRef(0)
  const resume = useRef(Math.max(0, Math.min(100, Number(info?.resumeOffset) || 0)))
  const position = useRef(null)
  const exiting = useRef(false)
  const hideTimers = useRef({ outline: null, tools: null })
  const fontRef = useRef(settings.fontSize)
  fontRef.current = settings.fontSize

  const chIndex = chapters.findIndex(c => c.id === chId)
  const prevCh = chIndex > 0 ? chapters[chIndex - 1] : null
  const nextCh = chIndex >= 0 && chIndex < chapters.length - 1 ? chapters[chIndex + 1] : null
  const currentChapterTitle = chTitle || chapters[chIndex]?.title || ''

  /* ---------------- 章节加载 ---------------- */
  const loadChapter = useCallback(async (targetCh, title) => {
    const request = ++requestRef.current
    position.current = null
    setLoading(true); setError(''); setParagraphs([])
    try {
      const result = await call('book.content', [sourceKey, bookId, targetCh, title ?? ''])
      if (request !== requestRef.current) return
      setParagraphs(result.paragraphs)
      setLoading(false)
    } catch (e) {
      if (request !== requestRef.current) return
      notifyError(e)
      setError('章节加载失败，可点击重试')
      setLoading(false)
    }
  }, [sourceKey, bookId])

  useEffect(() => {
    void loadChapter(chId, chTitle)
    return () => { requestRef.current++ }
  }, [chId, chTitle, loadChapter])

  // 设置开启「自动缓存」时，阅读的章节后台静默离线
  useEffect(() => {
    if (!settings.autoCache || loading || error || !paragraphs.length) return
    void call('cache.status', [sourceKey, bookId]).then(s => {
      if (!s?.chapters?.includes(chId)) {
        return call('cache.chapter', [sourceKey, bookId, chId, chTitle], { timeoutMs: 1_800_000 })
      }
    }).catch((error) => {
      // 自动缓存失败时用户以为已离线可读；后端 10 行/秒的上限也不适合记每次失败，用 debug。
      logWarn('cache', `自动缓存失败 ${bookId}/${chId}: ${errorText(error)}`)
    })
  }, [settings.autoCache, loading, error, paragraphs.length, sourceKey, bookId, chId, chTitle])

  /* ---------------- 历史与进度 ---------------- */
  const recordProgress = useCallback(async (pct) => {
    try {
      await saveHistoryEntry({
        sourceKey, bookId,
        title: info?.title || bookId,
        cover: info?.cover || '',
        author: info?.author || '',
        lastChId: chId,
        lastChTitle: currentChapterTitle,
        lastOffset: pct,
      })
    } catch (error) {
      // 进度写失败用户只会发现「重开退回上次位置」，留一条便于判断是存储还是源数据问题。
      logWarn('progress', `阅读进度保存失败 ${bookId}/${chId}: ${errorText(error)}`)
    }
  }, [sourceKey, bookId, chId, currentChapterTitle, info])

  // 滚动位置 → 进度百分比；防抖写历史
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !paragraphs.length || !settingsReady) return
    const request = requestRef.current
    let timer = null
    const onScroll = () => {
      if (request !== requestRef.current || !el.clientHeight) return
      const max = el.scrollHeight - el.clientHeight
      const pct = max > 0 ? Math.min(100, Math.round(el.scrollTop / max * 100)) : 100
      position.current = pct
      setProgressPct(pct)
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => { if (request === requestRef.current) void recordProgress(pct) }, 1200)
    }
    const observer = new ResizeObserver(() => {
      if (request !== requestRef.current || !el.clientHeight || !el.clientWidth) return
      observer.disconnect()
      const pct = resume.current
      el.scrollTop = (el.scrollHeight - el.clientHeight) * pct / 100
      position.current = pct
      setProgressPct(pct)
      el.addEventListener('scroll', onScroll, { passive: true })
      void recordProgress(pct)
    })
    observer.observe(el)
    return () => { observer.disconnect(); el.removeEventListener('scroll', onScroll); if (timer) clearTimeout(timer) }
  }, [paragraphs, recordProgress, settingsReady])

  const exit = async () => {
    if (exiting.current) return
    exiting.current = true
    requestRef.current++
    if (position.current !== null) await recordProgress(position.current)
    onExit()
  }

  /* ---------------- 字号：⌘/Ctrl+滚轮 ---------------- */
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return
      e.preventDefault()
      setSettings(prev => {
        const next = Math.min(MAX_FONT, Math.max(MIN_FONT, prev.fontSize + (e.deltaY < 0 ? 1 : -1)))
        if (next !== prev.fontSize) void saveSettings({ fontSize: next }).catch(() => {})
        return { ...prev, fontSize: next }
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  /* ---------------- 侧栏贴边展开 / 离开自动收起 ---------------- */
  const showOutline = useCallback(() => {
    if (hideTimers.current.outline) { clearTimeout(hideTimers.current.outline); hideTimers.current.outline = null }
    setOutlineOpen(true)
  }, [])
  const showTools = useCallback(() => {
    if (hideTimers.current.tools) { clearTimeout(hideTimers.current.tools); hideTimers.current.tools = null }
    setToolsOpen(true)
  }, [])
  const scheduleHide = (which) => {
    if (which === 'outline' ? outlinePinned : toolsPinned) return
    if (hideTimers.current[which]) clearTimeout(hideTimers.current[which])
    hideTimers.current[which] = setTimeout(() => {
      const side = which === 'outline' ? 'left' : 'right'
      if (document.querySelector('.nh-dock-' + side + ':is(:hover,:focus-within,.is-pinned)')) return
      if (which === 'outline') setOutlineOpen(false); else setToolsOpen(false)
    }, AUTO_HIDE_MS)
  }

  useEffect(() => {
    const onMouseMove = (e) => {
      const w = window.innerWidth
      if (e.clientX <= EDGE_PX) showOutline(); else if (outlineOpen && !outlinePinned) scheduleHide('outline')
      if (e.clientX >= w - EDGE_PX) showTools(); else if (toolsOpen && !toolsPinned) scheduleHide('tools')
    }
    window.addEventListener('mousemove', onMouseMove)
    return () => {
      window.removeEventListener('mousemove', onMouseMove)
      for (const t of Object.values(hideTimers.current)) if (t) clearTimeout(t)
    }
  })
  useEffect(() => {
    if (outlinePinned) showOutline()
    else if (outlineOpen) scheduleHide('outline')
  }, [outlinePinned])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (toolsPinned) showTools()
    else if (toolsOpen) scheduleHide('tools')
  }, [toolsPinned])  // eslint-disable-line react-hooks/exhaustive-deps

  // 文字入口打开后直接固定。键盘焦点或指针留在面板内时，悬停预览不自动收起。
  const toggleDock = which => {
    const left = which === 'outline'
    const opening = left ? !outlineOpen : !toolsOpen
    if (left || window.innerWidth < 960) {
      setOutlinePinned(left && opening)
      setOutlineOpen(left && opening)
    }
    if (!left || window.innerWidth < 960) {
      setToolsPinned(!left && opening)
      setToolsOpen(!left && opening)
    }
    if (opening) requestAnimationFrame(() => {
      const side = left ? 'left' : 'right'
      document.querySelector('.nh-dock-' + side + '.is-open button')?.focus()
    })
  }

  /* ---------------- 键盘 ---------------- */
  const goCh = useCallback((target) => {
    if (!target || target.id === chId || exiting.current) return
    requestRef.current++
    if (position.current !== null) void recordProgress(position.current)
    position.current = null
    resume.current = 0
    setLoading(true); setParagraphs([])
    setChId(target.id); setChTitle(target.title); setProgressPct(0)
  }, [chId, recordProgress])
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || e.isComposing) return
      if (e.key === 'Escape') {
        if (!outlineOpen && !toolsOpen) return void exit()
        const side = toolsOpen && (!outlineOpen || e.target.closest?.('.nh-dock-right')) ? 'tools' : 'outline'
        toggleDock(side)
        document.getElementById('nh-' + side)?.focus()
      } else if (e.target.matches?.('input, textarea, select, [role=slider]')) return
      else if (e.key === 'ArrowLeft') goCh(prevCh)
      else if (e.key === 'ArrowRight') goCh(nextCh)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  /* ---------------- 缓存本章 ---------------- */
  useEffect(() => {
    setChapterCached(false); setChapterCaching(false)
    void call('cache.status', [sourceKey, bookId]).then(
      s => { if (s?.chapters?.includes(chId)) setChapterCached(true) },
      () => {}
    )
  }, [sourceKey, bookId, chId])

  useEffect(() => {
    const enest = window.enest || window.zapi
    const onEvent = ({ event, data }) => {
      if (event !== 'cache.progress' || data?.sourceKey !== sourceKey || data?.bookId !== bookId) return
      if (data.phase === 'chapter' && data.chId === chId) {
        setChapterCaching(false)
        setChapterCached(true)
      }
    }
    enest?.on?.('backend.event', onEvent)
    return () => enest?.off?.('backend.event', onEvent)
  }, [sourceKey, bookId, chId])

  const cacheThisChapter = useCallback(async () => {
    setChapterCaching(true)
    try {
      await call('cache.chapter', [sourceKey, bookId, chId, chTitle], { timeoutMs: 1_800_000 })
      setChapterCached(true)
    } catch (error) {
      // 用户明确点了「缓存本章」，失败后只把按钮态恢复回去，不提示也不留痕。
      logWarn('cache', `手动缓存失败 ${bookId}/${chId}: ${errorText(error)}`)
      notifyError(error)
    }
    finally { setChapterCaching(false) }
  }, [sourceKey, bookId, chId, chTitle])

  const setFont = (delta) => {
    setSettings(prev => {
      const next = Math.min(MAX_FONT, Math.max(MIN_FONT, prev.fontSize + delta))
      void saveSettings({ fontSize: next }).catch(() => {})
      return { ...prev, fontSize: next }
    })
  }

  return (
    <div className={`nh-reader nh-theme-${settings.readerTheme}`} style={{
      '--reader-font': `${settings.fontSize}px`,
      '--reader-line': settings.lineHeight,
      '--reader-para': `${settings.paraGap}px`,
      '--reader-width': `${settings.readerWidth}px`,
    }}>
      <div className="nh-reader-nav">
        <button type="button" id="nh-outline" className="pk-btn pk-btn-sm" aria-expanded={outlineOpen} onClick={() => toggleDock('outline')}>{outlineOpen ? '收起目录' : '目录'}</button>
        <button type="button" id="nh-tools" className="pk-btn pk-btn-sm" aria-expanded={toolsOpen} onClick={() => toggleDock('tools')}>{toolsOpen ? '收起工具' : '工具'}</button>
      </div>
      {/* 阅读视口 */}
      <div className="nh-reader-scroll" ref={scrollRef}>
        {loading && <div className="pk-loading-state" role="status">正在加载章节…</div>}
        {error && (
          <div className="nh-reader-error">
            <p>章节加载失败</p>
            <button className="pk-btn" onClick={() => void loadChapter(chId, chTitle)}>重试</button>
          </div>
        )}
        {!loading && !error && (
          <article className="nh-reader-article">
            <h1 className="nh-reader-title">{currentChapterTitle}</h1>
            {paragraphs.map((p, i) => (
              <p className="nh-reader-para" key={i}>{p}</p>
            ))}
            <div className="nh-reader-end">
              {nextCh
                ? <button className="pk-btn" onClick={() => goCh(nextCh)}>下一章：{nextCh.title} →</button>
                : <span className="pk-muted">—— 全书完 ——</span>}
            </div>
          </article>
        )}
      </div>

      {/* 底部居中进度指示（章节名 + 百分比） */}
      <div className="nh-reader-pageno" aria-live="polite">
        {loading ? '…' : (
          <>
            <span className="nh-reader-pageno-ep">{currentChapterTitle}</span>
            <span className="nh-reader-pageno-sep" aria-hidden>·</span>
            <span className="pk-mono">{progressPct}%</span>
          </>
        )}
      </div>

      {/* 左：目录大纲浮动栏 */}
      <aside
        className={`nh-dock nh-dock-left ${outlineOpen ? 'is-open' : ''} ${outlinePinned ? 'is-pinned' : ''}`}
        inert={outlineOpen ? undefined : ''}
        onBlur={() => scheduleHide('outline')}
        onMouseEnter={() => showOutline()}
        onMouseLeave={() => scheduleHide('outline')}
        aria-label="目录"
      >
        <div className="nh-dock-head">
          <span>{info?.title || '目录'}</span>
          <button
            className={`nh-pin ${outlinePinned ? 'pk-active' : ''}`}
            onClick={() => setOutlinePinned(v => !v)}
            title={outlinePinned ? '取消固定' : '固定侧栏'}
            aria-pressed={outlinePinned}
          >
            <span aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('pin') }} />
          </button>
        </div>
        <ol className="nh-dock-list">
          {[...chapters].reverse().map(ch => (
            <li key={ch.id}>
              <button
                className={ch.id === chId ? 'nh-dock-item pk-active' : 'nh-dock-item'}
                onClick={() => goCh(ch)}
              >
                {ch.title}
              </button>
            </li>
          ))}
          {!chapters.length && <li className="nh-dock-item pk-muted">（无目录信息）</li>}
        </ol>
      </aside>

      {/* 右：功能浮动栏 */}
      <aside
        className={`nh-dock nh-dock-right ${toolsOpen ? 'is-open' : ''} ${toolsPinned ? 'is-pinned' : ''}`}
        inert={toolsOpen ? undefined : ''}
        onBlur={() => scheduleHide('tools')}
        onMouseEnter={() => showTools()}
        onMouseLeave={() => scheduleHide('tools')}
        aria-label="阅读工具"
      >
        <div className="nh-dock-head">
          <span>阅读</span>
          <button
            className={`nh-pin ${toolsPinned ? 'pk-active' : ''}`}
            onClick={() => setToolsPinned(v => !v)}
            title={toolsPinned ? '取消固定' : '固定侧栏'}
            aria-pressed={toolsPinned}
          >
            <span aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('pin') }} />
          </button>
        </div>
        <div className="nh-dock-tools">
          <button className="pk-btn pk-btn-sm" onClick={() => void exit()}>退出阅读</button>
          <button className="pk-iconbtn pk-iconbtn--sm" disabled={!prevCh} onClick={() => goCh(prevCh)} aria-label="上一章" title="上一章"
            dangerouslySetInnerHTML={{ __html: pkIcon('chevronUp') }} />
          <button className="pk-iconbtn pk-iconbtn--sm" disabled={!nextCh} onClick={() => goCh(nextCh)} aria-label="下一章" title="下一章"
            dangerouslySetInnerHTML={{ __html: pkIcon('chevronDown') }} />
          <button
            className="pk-btn pk-btn-sm"
            disabled={chapterCaching || !paragraphs.length}
            onClick={() => void cacheThisChapter()}
            title="把当前章节缓存到本地，离线可读"
          >
            {chapterCaching ? <><span className="enest-runner" aria-hidden="true" />缓存中…</> : chapterCached ? '已缓存' : '缓存本章'}
          </button>
          <div className="nh-zoom">
            <button className="pk-btn pk-btn-sm" onClick={() => setFont(-1)} title="减小字号">A−</button>
            <button className="nh-zoom-value pk-mono" title="字号">{settings.fontSize}px</button>
            <button className="pk-btn pk-btn-sm" onClick={() => setFont(1)} title="增大字号">A＋</button>
          </div>
          <div className="nh-dock-meta pk-muted">
            <div>{chIndex >= 0 ? `${chIndex + 1} / ${chapters.length} 章` : ''}</div>
            <div>{progressPct}%</div>
          </div>
        </div>
      </aside>
    </div>
  )
}
