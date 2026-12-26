import { useCallback, useEffect, useState } from 'react'
import { CheckCircle, Copy, Image, Warning, XCircle } from '@phosphor-icons/react'
import { useApp } from '../js/state'
import * as api from '../js/api'
import type { UploadTask } from '../shared/contracts'
import { Empty } from '../components/base'
import { Glyph } from '../components/Glyph'
import { Button, Tooltip } from '../ui'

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

export function UploadView() {
  const app = useApp()
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const hasClipboard = useClipboardHasImage()
  const bed = app.defaultBed

  const start = useCallback(async (files: Array<{ handleId: string; name: string; size: number }>) => {
    if (!bed || !files.length) return
    setBusy(true)
    try {
      for (const file of files) await api.upload.handle(bed.id, file.handleId, file.name, api.mimeOf(file.name))
    } catch (error) {
      await app.notify(error instanceof Error ? error.message : String(error), 'error')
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
      <div className="pb-view-inner">
        <Empty
          icon={<Glyph icon={Image} size={26} />}
          title="还没有配置图床"
          body="先添加一个图床，就可以把剪贴板或本地图片上传上去。"
          action={<Button variant="primary" onClick={() => { app.setSettingsPanel('beds'); app.setNav('settings') }}>添加图床</Button>}
        />
      </div>
    )
  }

  const recent = app.tasks.slice(0, 8)

  return (
    <div className="pb-upload">
      <section
        className={`pb-dropzone ${dragging ? 'is-dragging' : ''}`}
        onDragOver={event => { event.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        aria-label="上传区域"
      >
        <div className="pb-dropzone-icon"><Glyph icon={Image} size={30} /></div>
        <h2 className="pb-dropzone-title">拖入图片，或点击选择</h2>
        <p className="pb-dropzone-body">
          上传到 <strong>{bed.name}</strong>
          {app.beds.length > 1 ? <span className="pb-dropzone-hint">（可在设置里更换默认图床）</span> : null}
        </p>
        <div className="pb-dropzone-actions">
          <Button variant="primary" disabled={busy} onClick={() => { void api.host.pickImages(true).then(start) }}>选择图片</Button>
          <Button disabled={busy || !hasClipboard} onClick={uploadClipboard}>上传剪贴板图片</Button>
        </div>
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
          <p className="pb-queue-empty">还没有上传记录</p>
        )}
      </section>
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
          : <span className="pb-spinner-ring" />}
      </span>
      <span className="pb-task-main">
        <span className="pb-task-name" title={task.fileName}>{task.fileName}</span>
        {state === 'uploading' || state === 'reading' ? <span className="pb-task-bar" aria-hidden="true"><span style={{ width: `${task.progress}%` }} /></span> : null}
        {state === 'done' && task.url ? (
          <a className="pb-task-url" href={task.url} title={task.url} onClick={event => { event.preventDefault(); void api.getApi().shell.openExternal(task.url) }}>{task.url}</a>
        ) : null}
      </span>
      {state === 'queued' || state === 'reading' || state === 'uploading' ? (
        <button type="button" className="pb-icon-btn" aria-label="取消上传" title="取消上传"
          onClick={() => { void api.upload.cancel(task.id).catch(() => api.host.toast('取消上传失败，请重试', 'error')) }}>
          <Glyph icon={XCircle} size={16} />
        </button>
      ) : null}
      {state === 'failed' ? (
        <Tooltip content={task.error}>
          <span className="pb-task-error"><Glyph icon={Warning} size={14} />失败</span>
        </Tooltip>
      ) : null}
      {state === 'done' && task.url ? (
        <Tooltip content={copied ? '已复制' : '复制链接'}>
          <button type="button" className="pb-task-copy" aria-label="复制链接" onClick={() => { void copy() }}>
            <Glyph icon={Copy} size={14} />
          </button>
        </Tooltip>
      ) : null}
    </li>
  )
}

