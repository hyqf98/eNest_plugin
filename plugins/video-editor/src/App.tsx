/**
 * 主界面：导入、工具栏、预览、时间轴、导出。
 *
 * 没有素材时显示导入入口；有素材后上面是预览、下面是时间轴，导出面板从右侧滑出。
 * 工程每次改动后自动存进私有存储；下次打开时请用户确认一次读取原视频后恢复。
 */

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { ArrowClockwise, ArrowCounterClockwise, Export, FilmSlate, FolderOpen, Scissors, Trash } from '@phosphor-icons/react'
import type { ExportSettings, SystemStatus } from './shared/contracts'
import { startActivity } from '@enest/plugin-kit/activity'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { Button } from './ui/index'
import { backend, host, onBackendExit } from './js/api'
import { buildExportPlan, canStreamCopy } from './js/export/plan'
import { chooseDestination, probeWebEncoders, startExport, type RunningExport, type WebEncoders } from './js/exportController'
import { exportTracks } from './shared/exportTracks'
import { openMedia, readSaved, restoreSaved, serializeProject, writeSaved } from './js/mediaSession'
import { clipAt, GAP, timelineLength } from './js/model/clips'
import { useEditorState } from './js/useEditorState'
import { ExportPanel } from './jsx/ExportPanel'
import { Preview } from './jsx/Preview'
import { Timeline } from './jsx/Timeline/Timeline'

const DEFAULT_SETTINGS: ExportSettings = { format: 'mp4', quality: 'medium', resolution: 'keep', mute: false }

export function App() {
  const editor = useEditorState()
  const { project, media, selectedId, playhead, setPlayhead, setSelectedId, undo, redo, load } = editor
  const [playing, setPlaying] = useState(false)
  const [dropActive, setDropActive] = useState(false)
  const length = useMemo(() => Math.max(timelineLength(project.video), timelineLength(project.audio)), [project])
  const seek = useCallback((time: number) => {
    setPlaying(false)
    setPlayhead(time)
  }, [setPlayhead])
  // 从选择文件到载入完成共用一个入口，避免迟到的授权替换导出中的素材。
  const [loading, setLoading] = useState(true)
  const importing = useRef(false)
  const mounted = useRef(true)
  const [notice, setNotice] = useState<{ level: 'info' | 'error'; text: string } | null>(null)
  const [status, setStatus] = useState<SystemStatus>({ ffmpeg: false, ffprobe: false, platform: '' })
  const [encoders, setEncoders] = useState<WebEncoders>({ video: false, aac: false, mp3: false })
  const [exportOpen, setExportOpen] = useState(false)
  const [settings, setSettings] = useState<ExportSettings>(DEFAULT_SETTINGS)
  const runningExport = useRef<RunningExport | null>(null)
  const choosingDestination = useRef(false)
  const exportActivity = useRef<ReturnType<typeof startActivity> | null>(null)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      choosingDestination.current = false
      exportActivity.current?.end()
      runningExport.current?.cancel()
      runningExport.current = null
    }
  }, [])
  const [exporting, setExporting] = useState(false)
  const [canCancel, setCanCancel] = useState(false)
  const locked = exporting || loading
  const [progress, setProgress] = useState<number | null>(null)
  const [stage, setStage] = useState<string | null>(null)
  // 正在恢复工程时不要把空工程写进存储
  const restoring = useRef(true)

  const fail = useCallback((error: unknown, fallback: string) => {
    setNotice({ level: 'error', text: pluginErrorMessage(error, fallback) })
  }, [])

  /* ---------- 启动：探测环境，尝试恢复上次的工程 ---------- */

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const hello = await backend.hello()
        if (alive) setStatus(hello)
      } catch {
        // 后端没授权或启动失败：按没有 ffmpeg 处理，导入时会再试
      }
      const saved = await readSaved()
      if (!alive) return
      try {
        if (!saved) return
        const restored = await restoreSaved(saved)
        if (!alive) return
        if (restored) {
          load(restored.media, restored.project)
          setNotice({ level: 'info', text: `已恢复「${saved.name}」上次的剪辑` })
        } else {
          // 用户在确认框里点了取消：保留存下来的工程，下次打开再问
        }
      } catch (error) {
        if (alive) fail(error, '恢复上次的剪辑失败，请检查素材位置后重新打开')
      } finally {
        if (alive) {
          restoring.current = false
          setLoading(false)
        }
      }
    })()
    const off = onBackendExit(() => {
      exportActivity.current?.end('error')
      runningExport.current?.cancel()
      setNotice({ level: 'error', text: '后台服务意外退出，预览和导出已不可用，请点「换视频」重新导入' })
    })
    return () => { alive = false; off() }
  }, [load, fail])

  /* ---------- 载入素材后：探测这台机器的内置编码能力 ---------- */

  useEffect(() => {
    if (!media) return
    let alive = true
    void probeWebEncoders(media.info.width, media.info.height)
      .then(result => { if (alive) setEncoders(result) })
      .catch(() => undefined)
    return () => { alive = false }
  }, [media?.info.width, media?.info.height])

  /* ---------- 自动保存 ---------- */

  const saveTimer = useRef<number>()
  const [saveState, setSaveState] = useState('')
  const saveProject = useCallback(async () => {
    window.clearTimeout(saveTimer.current)
    if (restoring.current || !media) return
    try {
      await writeSaved(serializeProject(media, project))
      setSaveState('已保存')
    } catch (error) {
      setSaveState('保存失败')
      throw error
    }
  }, [media, project])

  useEffect(() => {
    if (!media) return
    setSaveState('待保存')
    saveTimer.current = window.setTimeout(() => {
      void saveProject().catch(error => fail(error, '保存工程失败'))
    }, 400)
    const unsubscribe = host.beforeClose(saveProject)
    return () => {
      window.clearTimeout(saveTimer.current)
      unsubscribe()
    }
  }, [media, saveProject, fail])

  /* ---------- 导入 ---------- */

  const importFile = useCallback(async (choose: typeof host.pickVideo) => {
    if (restoring.current || importing.current || runningExport.current || choosingDestination.current) return
    importing.current = true
    setLoading(true)
    setNotice(null)
    setPlaying(false)
    try {
      const file = await choose()
      if (!file || !mounted.current) return
      // 先确认刚刚的剪辑已提交。读取新素材失败时，仍可从上次工程恢复。
      await saveProject()
      if (!mounted.current) return
      const loaded = await openMedia({ file })
      if (!mounted.current) return
      setExportOpen(false)
      load(loaded)
    } catch (error) {
      fail(error, '导入失败，请重新选择视频')
    } finally {
      importing.current = false
      setLoading(false)
    }
  }, [load, fail, saveProject])

  const pick = () => { void importFile(host.pickVideo) }
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDropActive(false)
    const first = event.dataTransfer.files?.[0]
    if (first) void importFile(() => host.fromDrop([first]))
  }

  /* ---------- 剪辑操作 ---------- */

  const selectedKind = useMemo(() => {
    if (!selectedId) return null
    if (project.video.some(clip => clip.id === selectedId)) return 'video'
    return project.audio.some(clip => clip.id === selectedId) ? 'audio' : null
  }, [project, selectedId])
  const splitAtPlayhead = () => {
    if (selectedKind) editor.actions.split(selectedKind, playhead)
    else editor.actions.splitBoth(playhead)
  }

  const removeSelected = useCallback(() => {
    if (selectedId) editor.actions.remove(selectedId)
  }, [selectedId, editor.actions])

  /* ---------- 快捷键 ---------- */

  // 使用函数更新读取播放头，播放时无需每帧重新绑定快捷键。
  const frameRate = media?.info.frameRate || 30
  useEffect(() => {
    if (!media || locked) return
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return
      const target = event.target instanceof HTMLElement ? event.target : null
      if (target?.isContentEditable || target?.closest('input, textarea, select, [role="listbox"], .pk-select-pop')) return
      if (event.key === 'Escape') {
        if (exportOpen) setExportOpen(false)
        else setSelectedId(null)
        return
      }
      if (target?.closest('.ve-export')) return
      const mod = event.metaKey || event.ctrlKey
      if (event.code === 'Space') {
        if (target?.closest('button, [role="button"]')) return
        if (!event.repeat && length > 0) setPlaying(active => !active)
      } else if (mod && event.key.toLowerCase() === 'z') {
        if (event.shiftKey) redo()
        else undo()
      } else if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId) {
        removeSelected()
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        setPlaying(false)
        const delta = (event.key === 'ArrowLeft' ? -1 : 1) * (mod ? 1 : 1 / frameRate)
        setPlayhead(time => Math.max(0, Math.min(length, time + delta)))
      } else if (event.key === 'Home' || event.key === 'End') {
        seek(event.key === 'Home' ? 0 : length)
      } else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [media, locked, exportOpen, selectedId, length, frameRate, removeSelected, seek, undo, redo, setPlayhead, setSelectedId])

  /* ---------- 导出 ---------- */

  const plan = useMemo(() => buildExportPlan(project), [project])
  const { duration } = useMemo(() => exportTracks(plan, settings), [plan, settings])
  const fastCopy = useMemo(() => canStreamCopy(project), [project])

  const startExportFlow = useCallback(() => {
    if (!media || duration <= 0 || importing.current || runningExport.current || choosingDestination.current) return
    choosingDestination.current = true
    setExporting(true)
    setStage('选择保存位置…')
    setPlaying(false)
    void (async () => {
      const destination = await chooseDestination(settings, project.name).catch(error => { fail(error, '选择保存位置失败'); return null })
      if (!choosingDestination.current) return
      choosingDestination.current = false
      if (!destination) {
        setExporting(false)
        setStage(null)
        return
      }
      const activity = startActivity('视频导出')
      exportActivity.current = activity
      try {
        const run = startExport({
          mediaId: media.mediaId,
          videoUrl: media.videoUrl,
          settings,
          video: plan.video,
          audio: plan.audio,
          canStreamCopy: fastCopy,
          width: media.info.width,
          height: media.info.height,
          useFfmpeg: status.ffmpeg,
        }, destination.handleId, {
          onProgress: ratio => { setProgress(ratio); activity.update(ratio) },
          onStage: setStage,
          onCommit: () => {
            setCanCancel(false)
            setStage('正在写入成品…')
          },
        })
        runningExport.current = run
        setCanCancel(true)
        const outcome = await run.done
        if (runningExport.current !== run) return
        if (outcome.ok) {
          activity.end('success')
          setNotice({ level: 'info', text: '导出完成，共 ' + (outcome.bytes / 1048576).toFixed(1) + ' MB' + (outcome.engine === 'web' ? '（内置引擎）' : '') })
        } else if (!outcome.cancelled) {
          activity.end('error')
          setNotice({ level: 'error', text: '导出失败：' + outcome.message })
        }
      } catch (error) {
        activity.end('error')
        fail(error, '导出失败')
      } finally {
        activity.end()
        exportActivity.current = null
        runningExport.current = null
        setExporting(false)
        setCanCancel(false)
        setProgress(null)
        setStage(null)
      }
    })()
  }, [media, duration, plan, settings, project.name, fastCopy, status.ffmpeg, fail])

  const cancelExportFlow = useCallback(() => {
    setCanCancel(false)
    setStage('正在取消…')
    runningExport.current?.cancel()
  }, [])
  const closeExport = useCallback(() => setExportOpen(false), [])

  /* ---------- 渲染 ---------- */

  const hasAudio = media?.info.hasAudio ?? false
  const canSplitTrack = (clips: typeof project.video) => {
    const clip = clipAt(clips, playhead)
    if (!clip) return false
    const offset = playhead - clip.timelineStart
    return offset >= GAP.minDuration && clip.sourceEnd - clip.sourceStart - offset >= GAP.minDuration
  }
  const canSplit = selectedKind ? canSplitTrack(project[selectedKind]) : canSplitTrack(project.video) || canSplitTrack(project.audio)
  const splitLabel = selectedKind === 'video' ? '剪开画面' : selectedKind === 'audio' ? '剪开声音' : '剪开'

  return (
    <div className="ve-app" data-drop={dropActive || undefined}
      onDragOver={event => {
        event.preventDefault()
        if (!loading && !exporting && event.dataTransfer.types.includes('Files')) setDropActive(true)
      }}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropActive(false)
      }}
      onDrop={onDrop}
    >
      {notice && (
        <div className={`ve-notice ve-notice-${notice.level}`} role={notice.level === 'error' ? 'alert' : 'status'}>
          <span>{notice.text}</span>
          <button type="button" className="ve-notice-close" aria-label="关闭提示" onClick={() => setNotice(null)}>×</button>
        </div>
      )}

      {!media ? (
        <div className="pk-empty-state ve-empty">
          <FilmSlate className="ve-empty-icon" weight="duotone" aria-hidden="true" />
          <p className="ve-empty-title">拖入视频开始剪辑</p>
          <p className="ve-empty-hint">支持 MP4、MOV 和 WebM</p>
          <div className="ve-empty-actions">
            <Button variant="primary" onClick={pick} disabled={loading}>
              {loading ? '正在读取…' : '选择视频'}
            </Button>
          </div>
          {!status.ffmpeg && <p className="ve-empty-hint">使用内置引擎导出，时间轴以色块显示片段。</p>}
        </div>
      ) : (
        <>
          <header className="ve-toolbar">
            <FilmSlate className="ve-file-icon" aria-hidden="true" />
            <span className="ve-file-name" title={media.file.displayPath}>{media.file.name}</span>
            <div className="ve-toolbar-group">
              <Button variant="ghost" className="ve-tool-btn" onClick={splitAtPlayhead} disabled={!canSplit || locked} aria-label={splitLabel} title={selectedKind ? `在播放头处${splitLabel}，按 Esc 取消选中` : '在播放头处剪开全部轨道'}>
                <Scissors /> {splitLabel}
              </Button>
              <Button variant="ghost" className="ve-tool-btn" onClick={removeSelected} disabled={!selectedId || locked} aria-label="删除选中的片段" title="删除选中的片段">
                <Trash /> 删除
              </Button>
            </div>
            <div className="ve-toolbar-group">
              <Button variant="ghost" className="ve-icon-btn" onClick={editor.undo} disabled={!editor.canUndo || locked} aria-label="撤销" title={status.platform === 'darwin' ? '撤销（⌘Z）' : '撤销（Ctrl Z）'}><ArrowCounterClockwise /></Button>
              <Button variant="ghost" className="ve-icon-btn" onClick={editor.redo} disabled={!editor.canRedo || locked} aria-label="重做" title={status.platform === 'darwin' ? '重做（⇧⌘Z）' : '重做（Ctrl Shift Z）'}><ArrowClockwise /></Button>
            </div>
            <Button variant="ghost" className="ve-tool-btn" onClick={pick} disabled={exporting || loading} aria-label="换一个视频">
              {loading ? <span className="enest-runner" aria-hidden="true" /> : <FolderOpen />} {loading ? '正在读取…' : '换视频'}
            </Button>
            <span role="status" className="ve-save-state">{saveState}</span>
            <Button variant="primary" className="ve-export-trigger" onClick={() => {
              if (!exportOpen) setPlaying(false)
              setExportOpen(open => !open)
            }} disabled={exporting || loading} aria-expanded={exportOpen}>
              <Export /> {exportOpen ? '收起设置' : '导出设置'}
            </Button>
          </header>

          <div className="ve-stage">
            <Preview
              key={media.mediaId}
              length={length}
              playing={playing}
              onPlaying={setPlaying}
              videoUrl={media.videoUrl}
              video={project.video}
              audio={project.audio}
              playhead={playhead}
              hasAudio={hasAudio}
              onPlayhead={editor.setPlayhead}
            />
            {exportOpen && (
              <ExportPanel
                settings={settings}
                onSettings={setSettings}
                status={status}
                canEncodeVideo={encoders.video}
                duration={duration}
                fastCopy={fastCopy}
                busy={locked}
                progress={progress}
                stage={stage}
                onStart={startExportFlow}
                onCancel={canCancel ? cancelExportFlow : undefined}
                onClose={closeExport}
              />
            )}
          </div>

          <Timeline
            locked={locked}
            key={media.mediaId}
            length={length}
            duration={project.duration}
            video={project.video}
            audio={project.audio}
            playhead={playhead}
            selectedId={selectedId}
            thumbsUrl={media.thumbsUrl}
            thumbWidth={media.thumbWidth}
            waveformUrl={media.waveformUrl}
            hasAudio={hasAudio}
            onSeek={seek}
            onSelect={editor.setSelectedId}
            onMove={editor.actions.move}
            onResize={editor.actions.resize}
          />
        </>
      )}
    </div>
  )
}
