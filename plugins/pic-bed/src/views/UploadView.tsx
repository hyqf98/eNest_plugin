import { type CSSProperties, useCallback, useEffect, useState } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { CheckCircle, CloudArrowUp, Warning, XCircle } from '@phosphor-icons/react'
import { useApp } from '../js/state'
import * as api from '../js/api'
import type { UploadTask } from '../shared/contracts'
import { Glyph } from '../components/Glyph'
import { Button, Select, Tooltip } from '../ui'

/** 剪贴板里是图片时才允许「上传剪贴板」；每次进入或聚焦时探测一次 */
function useClipboardHasImage(): boolean {
  const [has, setHas] = useState(false)
  useEffect(() => {
    let disposed = false
    const probe = (): void => { void api.host.readClipboardImage().then(image => { if (!disposed) setHas(!!image) }).catch(() => undefined) }
    probe()
    window.addEventListener('focus', probe)
    return () => { disposed = true; window.removeEventListener('focus', probe) }
  }, [])
  return has
}

/** 添加第一个图床和拖入照片共用相片插图。 */
function UploadArtwork() {
  return (
    <div className="pb-dropzone-icon" aria-hidden="true">
      <span className="pb-print" />
      <span className="pb-print" />
      <span className="pb-print" />
      <span className="pb-print-cloud"><Glyph icon={CloudArrowUp} size={28} /></span>
    </div>
  )
}

export function UploadView() {
  const app = useApp()
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const hasClipboard = useClipboardHasImage()
  const bed = app.targetBed

  const start = useCallback(async (files: Array<{ handleId: string; name: string; size: number }>) => {
    if (!bed || !files.length) return
    setBusy(true)
    try {
      for (const file of files) {
        try { await api.upload.handle(bed.id, file.handleId, file.name, api.mimeOf(file.name)) }
        catch (error) { app.notify(file.name + ' 提交失败：' + (error instanceof Error ? error.message : String(error)), 'error') }
      }
    } finally { setBusy(false) }
  }, [bed, app])

  const uploadClipboard = useCallback(async () => {
    if (!bed) return
    setBusy(true)
    try {
      const image = await api.host.readClipboardImage()
      if (!image) { await app.notify('剪贴板里没有图片', 'warn'); return }
      // readImage 给的是 PNG data URL；取扩展名固定为 png
      const base64 = image.dataUrl.split(',')[1] ?? ''
      await api.upload.bytes(bed.id, base64, `clipboard-${Date.now()}.png`, 'image/png')
    } catch (error) {
      await app.notify(error instanceof Error ? error.message : String(error), 'error')
    } finally { setBusy(false) }
  }, [bed, app])

  const onDrop = useCallback((event: React.DragEvent) => {
    event.preventDefault()
    setDragging(false)
    const files = Array.from(event.dataTransfer.files)
    if (!files.length) return
    void api.host.dropImages(files).then(start).catch(error => { void app.notify(error instanceof Error ? error.message : String(error), 'error') })
  }, [start, app])

  if (!bed) {
    return (
      <div className="pb-view-inner pb-upload-setup">
        <UploadArtwork />
        <h2 className="pb-dropzone-title">还没有配置图床</h2>
        <Button variant="primary" onClick={() => app.navigate('settings', 'beds')}>
          添加图床
        </Button>
      </div>
    )
  }

  const recent = app.tasks
  const pick = async () => {
    setBusy(true)
    try { await start(await api.host.pickImages(true)) }
    catch (error) { app.notify(error instanceof Error ? error.message : String(error), 'error') }
    finally { setBusy(false) }
  }

  return (
    <div className="pb-upload">
      <header className="pb-target">
        <span>当前图床</span>
        <Select ariaLabel="切换图床" value={bed.id} options={app.beds.map(item => ({ value: item.id, label: item.name }))} onChange={app.setTargetBed} />
      </header>
      <section
        className={`pb-dropzone ${dragging ? 'is-dragging' : ''}`}
        onDragOver={event => { event.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        aria-label="上传区域"
      >
        <UploadArtwork />
        <h2 className="pb-dropzone-title">拖入图片即可上传</h2>
      </section>

      <section className="pb-queue" aria-label="上传记录">
        <header className="pb-queue-head">
          <h3 className="pb-section-title">最近上传</h3>
          {app.activeCount ? <span className="pb-badge">{app.activeCount} 个进行中</span> : null}
        </header>
        {recent.length ? (
          <ul className="pb-queue-list">
            {recent.map(task => <TaskRow key={task.id} task={task} />)}
          </ul>
        ) : (
          <p className="pk-empty-state is-compact"><span>还没有上传记录</span></p>
        )}
      </section>
      <footer className="pb-upload-actions">
        <span title={bed.name}>上传到 {bed.name}</span>
        <Button disabled={busy || !hasClipboard} onClick={uploadClipboard}>上传剪贴板</Button>
        <Button variant="primary" disabled={busy} onClick={pick}>选图上传</Button>
      </footer>
    </div>
  )
}

function TaskRow({ task }: { task: UploadTask }) {
  const app = useApp()
  const [copied, setCopied] = useState(false)
  const copy = async (): Promise<void> => {
    if (!task.url) return
    await api.host.writeText(api.formatLink(app.settings.linkFormat, app.settings.customLinkTemplate, task.url, task.fileName))
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }
  const state = task.state
  return (
    <li className={`pb-task is-${state}`}>
      <span className="pb-task-icon" aria-hidden="true">
        {state === 'done' ? <Glyph icon={CheckCircle} size={16} />
          : state === 'failed' || state === 'cancelled' ? <Glyph icon={XCircle} size={16} />
          : state === 'queued' ? <span className="enest-runner" /> : <Glyph icon={CloudArrowUp} size={16} />}
      </span>
      <span className="pb-task-main">
        <span className="pb-task-name" title={task.fileName}>{task.fileName}</span>
        <span className="pb-task-bed">{task.bedName} · {{ queued: '等待中', reading: '读取中', uploading: '上传中', failed: '上传失败', done: '已上传', cancelled: '已取消' }[state]}</span>
        {state === 'uploading' || state === 'reading' ? (
          <span className="enest-progress" role="progressbar" aria-label={`上传 ${task.fileName}`}
            aria-valuenow={state === 'reading' ? undefined : task.progress} data-indeterminate={state === 'reading'}
            style={{ '--enest-progress': `${task.progress}%` } as CSSProperties} />
        ) : null}
        {state === 'done' && task.url ? (
          <a className="pb-task-url" href={task.url} title={task.url} onClick={event => { event.preventDefault(); void api.getApi().shell.openExternal(task.url) }}>{task.url}</a>
        ) : null}
      </span>
      {state === 'queued' || state === 'reading' || state === 'uploading' ? (
        <button type="button" className="pk-btn" aria-label="取消上传"
          onClick={() => { void api.upload.cancel(task.id).catch(() => api.host.toast('取消上传失败，请重试', 'error')) }}>
          取消上传
        </button>
      ) : null}
      {state === 'failed' ? (
        <Tooltip content={pluginErrorMessage(task.error, '上传失败，请检查图床设置后重试。')}>
          <span className="pb-task-error"><Glyph icon={Warning} size={14} />失败</span>
        </Tooltip>
      ) : null}
      {state === 'done' && task.url ? (
        <div className="pb-task-actions">
          <Button size="sm" onClick={() => api.getApi().shell.openExternal(task.url)}>查看原图</Button>
          <Button size="sm" onClick={copy}>{copied ? '已复制' : '复制链接'}</Button>
        </div>
      ) : null}
    </li>
  )
}

