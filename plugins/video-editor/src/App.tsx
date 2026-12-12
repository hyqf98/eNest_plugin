/**
 * 主界面：导入、工具栏、预览、时间轴、导出。
 *
 * 没有素材时显示导入入口；有素材后上面是预览、下面是时间轴，导出面板从右侧滑出。
 * 工程每次改动后自动存进私有存储；下次打开时请用户确认一次读取原视频后恢复。
 */

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { ArrowClockwise, ArrowCounterClockwise, FilmSlate, FolderOpen, Scissors, Trash } from '@phosphor-icons/react'
import type { ClipKind, ExportSettings, SystemStatus } from './shared/contracts'
import { Button } from './ui/index'
import { backend, host, onBackendExit } from './js/api'
import { buildExportPlan, canStreamCopy } from './js/export/plan'
import { chooseDestination, probeWebEncoders, startExport, type ExportOutcome, type RunningExport, type WebEncoders } from './js/exportController'
import { exportTracks } from './shared/exportTracks'
import { openMedia, readSaved, restoreSaved, serializeProject, writeSaved } from './js/mediaSession'
import { useEditorState } from './js/useEditorState'
import { ExportPanel } from './jsx/ExportPanel'
import { Preview } from './jsx/Preview'
import { Timeline } from './jsx/Timeline/Timeline'

const DEFAULT_SETTINGS: ExportSettings = { format: 'mp4', quality: 'medium', resolution: 'keep', mute: false }

export function App() {
  const editor = useEditorState()
  const { project, media, selectedId, playhead } = editor
  // 有没有素材看 media 就行；只有「正在读取」需要一个单独的标志
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState<{ level: 'info' | 'error'; text: string } | null>(null)
  const [status, setStatus] = useState<SystemStatus>({ ffmpeg: false, ffprobe: false, platform: '' })
  const [encoders, setEncoders] = useState<WebEncoders>({ video: false, aac: false, mp3: false })
  const [exportOpen, setExportOpen] = useState(false)
  const [settings, setSettings] = useState<ExportSettings>(DEFAULT_SETTINGS)
  const runningExport = useRef<RunningExport | null>(null)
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
          editor.load(restored.media, restored.project)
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
      setNotice({ level: 'error', text: '后台服务意外退出，预览和导出已不可用，请点「换视频」重新导入' })
    })
    return () => { alive = false; off() }
    // 这个副作用只在启动时跑一次，不随 editor 变化
  }, [])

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
      // 成功时 editor.load 会换掉 media，界面随之切换
      editor.load(await openMedia({ file }))
    } catch (error) {
      fail(error, '导入失败')
    } finally {
      setLoading(false)
    }
  }, [editor, fail])

  const pick = useCallback(() => {
    void (async () => {
      const file = await host.pickVideo().catch(error => { fail(error, '选择文件失败'); return null })
      if (file) await importFile(file)
    })()
  }, [importFile, fail])

  // 系统文件选择框不认扩展名白名单，这里在导入后再按内容判断；拖入时先按扩展名筛一道
  const onDrop = useCallback((event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    const first = event.dataTransfer.files?.[0]
    if (!first) return
    void (async () => {
      const file = await host.fromDrop([first]).catch(error => { fail(error, '读取拖入的文件失败'); return null })
      if (file) await importFile(file)
    })()
  }, [importFile, fail])

  /* ---------- 剪辑操作 ---------- */

  const splitAtPlayhead = useCallback(() => {
    const kind: ClipKind | null = project.video.some(clip => clip.id === selectedId) ? 'video'
      : project.audio.some(clip => clip.id === selectedId) ? 'audio' : null
    // 没选中片段时两条轨一起剪，这是最符合直觉的行为
    if (kind === null) { editor.actions.splitBoth(playhead); return }
    editor.actions.split(kind, playhead)
  }, [project, selectedId, playhead, editor.actions])

  const removeSelected = useCallback(() => {
    if (selectedId) editor.actions.remove(selectedId)
  }, [selectedId, editor.actions])

  /* ---------- 快捷键 ---------- */

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      // 输入框里的按键不拦
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      if (exporting) return
      const mod = event.metaKey || event.ctrlKey
      if (event.code === 'Space') { event.preventDefault(); document.querySelector<HTMLButtonElement>('.ve-icon-btn-main')?.click() }
      else if (mod && event.key.toLowerCase() === 'z') { event.preventDefault(); event.shiftKey ? editor.redo() : editor.undo() }
      else if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId) { event.preventDefault(); removeSelected() }
      else if (event.key === 'ArrowLeft') { event.preventDefault(); editor.setPlayhead(Math.max(0, playhead - (mod ? 1 : 1 / 30))) }
      else if (event.key === 'ArrowRight') { event.preventDefault(); editor.setPlayhead(Math.min(project.duration, playhead + (mod ? 1 : 1 / 30))) }
      else if (event.key === 'Home') { event.preventDefault(); editor.setPlayhead(0) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editor, exporting, selectedId, playhead, project.duration, removeSelected])

  /* ---------- 导出 ---------- */

  const plan = useMemo(() => buildExportPlan(project), [project])
  const { duration } = useMemo(() => exportTracks(plan, settings), [plan, settings])
  const fastCopy = useMemo(() => canStreamCopy(project), [project])

  const startExportFlow = useCallback(() => {
    if (!media || duration <= 0) return
    void (async () => {
      const destination = await chooseDestination(settings, project.name).catch(error => { fail(error, '选择保存位置失败'); return null })
      if (!destination) return
      const outcome = await new Promise<ExportOutcome>(resolve => {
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
          onProgress: setProgress,
          onStage: setStage,
        })
        runningExport.current = run
        setExporting(true)
        void run.done.then(resolve)
      })
      runningExport.current = null
      setExporting(false)
      setProgress(null)
      setStage(null)
      if (outcome.ok) {
        setNotice({ level: 'info', text: `导出完成，共 ${(outcome.bytes / 1048576).toFixed(1)} MB${outcome.engine === 'web' ? '（内置引擎）' : ''}` })
      } else if (!outcome.cancelled) {
        setNotice({ level: 'error', text: `导出失败：${outcome.message}` })
      }
    })()
  }, [media, duration, plan, settings, project.name, fastCopy, status.ffmpeg, fail])

  const cancelExportFlow = useCallback(() => { runningExport.current?.cancel() }, [])

  /* ---------- 渲染 ---------- */

  const hasAudio = media?.info.hasAudio ?? false
  const canSplit = media !== null && project.video.concat(project.audio).some(clip => playhead > clip.timelineStart + 0.05 && playhead < clip.timelineStart + clip.sourceEnd - clip.sourceStart - 0.05)

  return (
    <div className={`ve-app${media ? '' : ' is-empty'}`} onDragOver={event => event.preventDefault()} onDrop={onDrop}>
      {notice && (
        <div className={`ve-notice ve-notice-${notice.level}`} role={notice.level === 'error' ? 'alert' : 'status'}>
          <span>{notice.text}</span>
          <button type="button" className="ve-notice-close" aria-label="关闭提示" onClick={() => setNotice(null)}>×</button>
        </div>
      )}

      {!media ? (
        <div className="ve-empty">
          <FilmSlate className="ve-empty-icon" aria-hidden="true" />
          <p className="ve-empty-title">导入一个视频开始剪辑</p>
          <p className="ve-empty-hint">支持 MP4、MOV、WebM。把文件拖到这里，或者点下面的按钮选择。</p>
          <div className="ve-empty-actions">
            <Button variant="primary" onClick={pick} disabled={loading}>
              <FolderOpen /> {loading ? '正在读取…' : '选择视频'}
            </Button>
          </div>
          <p className="ve-empty-hint">
            {status.ffmpeg
              ? '已检测到 ffmpeg：缩略图和导出都由它处理。'
              : '没有检测到 ffmpeg：时间轴只显示色块，导出使用内置引擎，速度较慢。'}
          </p>
        </div>
      ) : (
        <>
          <header className="ve-toolbar">
            <span className="ve-file-name" title={media.file.displayPath}>{media.file.name}</span>
            <div className="ve-toolbar-group">
              <Button variant="ghost" className="ve-tool-btn" onClick={splitAtPlayhead} disabled={!canSplit || exporting} aria-label="在播放头处剪开" title="在播放头处剪开">
                <Scissors /> 剪开
              </Button>
              <Button variant="ghost" className="ve-tool-btn" onClick={removeSelected} disabled={!selectedId || exporting} aria-label="删除选中的片段" title="删除选中的片段">
                <Trash /> 删除
              </Button>
            </div>
            <div className="ve-toolbar-group">
              <Button variant="ghost" className="ve-icon-btn" onClick={editor.undo} disabled={!editor.canUndo || exporting} aria-label="撤销" title="撤销（⌘Z）"><ArrowCounterClockwise /></Button>
              <Button variant="ghost" className="ve-icon-btn" onClick={editor.redo} disabled={!editor.canRedo || exporting} aria-label="重做" title="重做（⇧⌘Z）"><ArrowClockwise /></Button>
            </div>
            <Button variant="ghost" className="ve-tool-btn" onClick={pick} disabled={exporting} aria-label="换一个视频">
              <FolderOpen /> 换视频
            </Button>
            <Button variant="primary" className="ve-export-trigger" onClick={() => setExportOpen(open => !open)} disabled={exporting} aria-expanded={exportOpen}>
              导出
            </Button>
          </header>

          <div className="ve-stage">
            <Preview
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
                onClose={() => setExportOpen(false)}
              />
            )}
          </div>

          <Timeline
            duration={project.duration}
            video={project.video}
            audio={project.audio}
            playhead={playhead}
            selectedId={selectedId}
            thumbsUrl={media.thumbsUrl}
            thumbWidth={media.thumbWidth}
            waveformUrl={media.waveformUrl}
            hasAudio={hasAudio}
            onSeek={editor.setPlayhead}
            onSelect={editor.setSelectedId}
            onMove={editor.actions.move}
            onResize={editor.actions.resize}
          />
        </>
      )}
    </div>
  )
}
