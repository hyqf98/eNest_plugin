/** Official-plugin adapter: DOM File objects contain only bytes returned by the authorized host API. */
const FILE_LIMIT = 32 * 1024 * 1024
const BATCH_LIMIT = 64 * 1024 * 1024

/** 仅释放调用方已用完的授权。目录、编辑器和后台仍在使用的句柄由持有方管理。 */
export async function releaseHandles(files, handles) {
  if (!files?.release || !handles?.length) return
  const ids = [...new Set(handles.map(handle => handle?.id).filter(Boolean))]
  for (let offset = 0; offset < ids.length; offset += 100) {
    await files.release(ids.slice(offset, offset + 100)).catch(() => {})
  }
}

/** 单次导入只返回内容，各种读取失败和大小校验失败也都释放选择器创建的句柄。 */
export async function readPickedFile(files, handle, { encoding = 'text', maxBytes = FILE_LIMIT, tooLarge } = {}) {
  try {
    if (handle.size > maxBytes) throw new Error(tooLarge || `${handle.name} 超过允许大小`)
    return await files.read({ handleId: handle.id, encoding, maxBytes })
  } finally {
    await releaseHandles(files, [handle])
  }
}

export async function readAuthorizedFiles(handles, { api = window.enest, maxBytes = FILE_LIMIT } = {}) {
  const files = (handles || []).filter(handle => handle.kind === 'file')
  if (files.length > 20 || files.reduce((sum, file) => sum + file.size, 0) > BATCH_LIMIT) throw new Error('一次最多导入 20 个文件，总大小不超过 64 MB')
  const result = []
  for (const handle of files) {
    if (handle.size > maxBytes) throw new Error(`${handle.name} 超过允许大小`)
    const dataUrl = await api.localFiles.read({ handleId: handle.id, encoding: 'dataUrl', maxBytes })
    const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=]*)$/.exec(dataUrl)
    if (!match) throw new Error('宿主返回的文件数据格式无效')
    const binary = atob(match[2]), bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    result.push(new File([bytes], handle.name, { type: match[1] }))
  }
  return result
}
export async function readDroppedFiles(files, options = {}) {
  const api = options.api || window.enest
  const handles = await api.localFiles.fromDrop(Array.from(files || []))
  try {
    return await readAuthorizedFiles(handles, { ...options, api })
  } finally {
    await releaseHandles(api.localFiles, handles)
  }
}
export function bindFileInput(input, { api = window.enest, maxBytes = FILE_LIMIT, onError = error => api.ui.toast({ message: error.message, type: 'error' }) } = {}) {
  let busy = false
  let active = true
  const click = event => {
    event.preventDefault()
    event.stopPropagation()
    if (busy) return
    busy = true
    void (async () => {
      const handles = await api.localFiles.pick({ kind: 'file', access: 'read', multiple: input.multiple })
      if (!handles.length) return
      let files
      try {
        if (!active) return
        files = await readAuthorizedFiles(input.multiple ? handles : handles.slice(0, 1), { api, maxBytes })
      } finally {
        await releaseHandles(api.localFiles, handles)
      }
      if (!active || !files.length) return
      const transfer = new DataTransfer()
      files.forEach(file => transfer.items.add(file))
      input.files = transfer.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })().catch(error => { if (active) onError(error) }).finally(() => { busy = false })
  }
  input.addEventListener('click', click)
  return () => { active = false; input.removeEventListener('click', click) }
}
