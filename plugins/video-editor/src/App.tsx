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
  // 有没有素材看 media 就行；只有「正在读取」需要一个单独的标志
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState<{ level: 'info' | 'error'; text: string } | null>(null)
  const [status, setStatus] = useState<SystemStatus>({ ffmpeg: false, ffprobe: false, platform: '' })
  const [encoders, setEncoders] = useState<WebEncoders>({ video: false, aac: false, mp3: false })
  const [exportOpen, setExportOpen] = useState(false)
  const [settings, setSettings] = useState<ExportSettings>(DEFAULT_SETTINGS)
  const runningExport = useRef<RunningExport | null>(null)
  const choosingDestination = useRef(false)
  const exportActivity = useRef<ReturnType<typeof startActivity> | null>(null)

  useEffect(() => () => {
    choosingDestination.current = false
    exportActivity.current?.end()
    runningExport.current?.cancel()
    runningExport.current = null
  }, [])
  const [exporting, setExporting] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [stage, setStage] = useState<string | null>(null)
  // 正在恢复工程时不要把空工程写进存储
  const restoring = useRef(true)

  const fail = useCallback((error: unknown, fallback: string) => {
    setNotice({ level: 'error', text: error instanceof Error ? error.message : fallback })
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
      if (!alive || !saved) { restoring.current = false; return }
      try {
        const restored = await restoreSaved(saved)
        if (!alive) return
        if (restored) {
          load(restored.media, restored.project)
          setNotice({ level: 'info', text: `已恢复「${saved.name}」上次的剪辑` })
        } else {
          // 用户在确认框里点了取消：保留存下来的工程，下次打开再问
        }
      } catch (error) {
        fail(error, '恢复上次的剪辑失败')
        // 文件被换过或读不出来，存下来的片段位置已不可信
        await writeSaved(null)
      } finally {
        if (alive) restoring.current = false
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

  useEffect(() => {
    if (restoring.current || !media) return
    const timer = setTimeout(() => { void writeSaved(serializeProject(media, project)) }, 400)
    return () => clearTimeout(timer)
  }, [project, media])

  /* ---------- 导入 ---------- */

  const importFile = useCallback(async (file: Parameters<typeof openMedia>[0]['file']) => {
    setLoading(true)
    setNotice(null)
    try {
      const loaded = await openMedia({ file })
      setPlaying(false)
      load(loaded)
    } catch (error) {
      fail(error, '导入失败')
    } finally {
      setLoading(false)
    }
  }, [load, fail])

  const pick = useCallback(() => {
    void (async () => {
      const file = await host.pickVideo().catch(error => { fail(error, '选择文件失败'); return null })
      if (file) await importFile(file)
    })()
  }, [importFile, fail])

  // 只接收宿主确认后的文件，导出中不能替换后台正在使用的素材。
  const onDrop = useCallback((event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDropActive(false)
    if (loading || exporting) return
    const first = event.dataTransfer.files?.[0]
    if (!first) return
    void (async () => {
      const file = await host.fromDrop([first]).catch(error => { fail(error, '读取拖入的文件失败'); return null })
      if (file) await importFile(file)
    })()
  }, [importFile, fail, loading, exporting])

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
    if (!media || exporting) return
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
  }, [media, exporting, exportOpen, selectedId, length, frameRate, removeSelected, seek, undo, redo, setPlayhead, setSelectedId])

  /* ---------- 导出 ---------- */

  const plan = useMemo(() => buildExportPlan(project), [project])
  const { duration } = useMemo(() => exportTracks(plan, settings), [plan, settings])
  const fastCopy = useMemo(() => canStreamCopy(project), [project])

  const startExportFlow = useCallback(() => {
    if (!media || duration <= 0 || runningExport.current || choosingDestination.current) return
    choosingDestination.current = true
    void (async () => {
      const destination = await chooseDestination(settings, project.name).catch(error => { fail(error, '选择保存位置失败'); return null })
      if (!choosingDestination.current) return
      choosingDestination.current = false
      if (!destination) return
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
        })
        runningExport.current = run
        setExporting(true)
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
        setProgress(null)
        setStage(null)
      }
    })()
  }, [media, duration, plan, settings, project.name, fastCopy, status.ffmpeg, fail])

  const cancelExportFlow = useCallback(() => { runningExport.current?.cancel() }, [])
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
        <div className="ve-empty">
          <FilmSlate className="ve-empty-icon" weight="duotone" aria-hidden="true" />
          <p className="ve-empty-title">导入视频</p>
          <p className="ve-empty-hint">将 MP4、MOV 或 WebM 视频拖到这里</p>
          <div className="ve-empty-actions">
            <Button variant="primary" onClick={pick} disabled={loading}>
              <FolderOpen /> {loading ? '正在读取…' : '选择视频'}
            </Button>
          </div>
          <p className="ve-empty-hint">
            {status.ffmpeg
              ? '由 FFmpeg 生成缩略图和音频波形，并处理导出。'
              : '使用内置引擎导出，时间轴以色块显示片段。'}
          </p>
        </div>
      ) : (
        <>
          <header className="ve-toolbar">
            <FilmSlate className="ve-file-icon" aria-hidden="true" />
            <span className="ve-file-name" title={media.file.displayPath}>{media.file.name}</span>
            <div className="ve-toolbar-group">
              <Button variant="ghost" className="ve-tool-btn" onClick={splitAtPlayhead} disabled={!canSplit || exporting} aria-label={splitLabel} title={selectedKind ? `在播放头处${splitLabel}，按 Esc 取消选中` : '在播放头处剪开全部轨道'}>
                <Scissors /> {splitLabel}
              </Button>
              <Button variant="ghost" className="ve-tool-btn" onClick={removeSelected} disabled={!selectedId || exporting} aria-label="删除选中的片段" title="删除选中的片段">
                <Trash /> 删除
              </Button>
            </div>
            <div className="ve-toolbar-group">
              <Button variant="ghost" className="ve-icon-btn" onClick={editor.undo} disabled={!editor.canUndo || exporting} aria-label="撤销" title={status.platform === 'darwin' ? '撤销（⌘Z）' : '撤销（Ctrl Z）'}><ArrowCounterClockwise /></Button>
              <Button variant="ghost" className="ve-icon-btn" onClick={editor.redo} disabled={!editor.canRedo || exporting} aria-label="重做" title={status.platform === 'darwin' ? '重做（⇧⌘Z）' : '重做（Ctrl Shift Z）'}><ArrowClockwise /></Button>
            </div>
            <Button variant="ghost" className="ve-tool-btn" onClick={pick} disabled={exporting || loading} aria-label="换一个视频">
              <FolderOpen /> {loading ? '正在读取…' : '换视频'}
            </Button>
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
                busy={exporting}
                progress={progress}
                stage={stage}
                onStart={startExportFlow}
                onCancel={cancelExportFlow}
                onClose={closeExport}
              />
            )}
          </div>

          <Timeline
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
