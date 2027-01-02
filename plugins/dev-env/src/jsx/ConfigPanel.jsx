/** 配置页：配置文件卡片 + 只读查看 Dialog（等宽 pre，4KB）。 */
import { useCallback, useEffect, useState } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { Button, Dialog, DialogContent, DialogTitle } from '../ui/index.jsx'
import { backend } from '../js/backend.js'
import { formatBytes } from '../js/format.js'
import { Glyph } from './icons.jsx'

export function ConfigPanel({ selected, say }) {
  const [files, setFiles] = useState(null)
  const [viewing, setViewing] = useState(null) // { path, content }

  useEffect(() => {
    let alive = true
    setFiles(null)
    backend.configs(selected.family, selected.id)
      .then(result => { if (alive) setFiles(result.files ?? []) })
      .catch(error => { if (alive) { setFiles([]); say(`配置清单加载失败：${error.message}`, 'error') } })
    return () => { alive = false }
  }, [selected.family, selected.id, say])

  const view = useCallback(async (file) => {
    setViewing({ path: file.path, content: null })
    try {
      const result = await backend.configRead(file.path)
      setViewing({ path: file.path, content: result.content ?? '' })
    } catch (error) {
      setViewing({ path: file.path, content: pluginErrorMessage(error, '无法读取配置，请检查文件权限。') })
    }
  }, [])

  if (files === null) return <div className="pk-loading-state" role="status">正在加载配置清单…</div>
  if (files.length === 0) return <div className="pk-empty-state is-compact"><span>该环境没有已知配置文件</span></div>

  return (
    <div className="config-list">
      {files.map((file, index) => (
        <button key={file.path} type="button" className="config-card" disabled={!file.exists}
          style={{ '--i': Math.min(index, 16) }} onClick={() => void view(file)}>
          <span className={'config-dot' + (file.exists ? ' on' : '')} aria-hidden="true" />
          <span className="mono config-path">{file.path}</span>
          <span className="config-bytes">{file.exists ? formatBytes(file.bytes) : '不存在'}</span>
          <span className="config-action">{file.exists ? <Glyph name="arrow" size={13} /> : null}</span>
        </button>
      ))}

      <Dialog open={Boolean(viewing)} onOpenChange={open => { if (!open) setViewing(null) }}>
        <DialogContent className="dev-dialog wide">
          <DialogTitle className="mono dialog-path">{viewing?.path}</DialogTitle>
          {viewing?.content === null
            ? <div className="pk-loading-state" role="status">正在读取前 4 KB…</div>
            : <pre className="preview-pre">{viewing?.content}</pre>}
          <div className="dialog-actions">
            <Button onClick={() => setViewing(null)}>关闭</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
