/** 维护当前输入与结果；切换内容后，旧的延迟转换、文件读取和粘贴都不再生效。 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { convert, convertLines, decodeDataUrl, encodeDataUrl, guessMime, locateError } from '../js/core.mjs'

const FILE_LIMIT = 8 * 1024 * 1024
const DEBOUNCE = 150

function transform({ input, mode, direction, batch }, options) {
  try {
    const started = performance.now()
    if (batch) {
      const rows = convertLines(input, mode, direction, options)
      const output = rows.map(row => row.ok ? row.value : `[第 ${row.line} 行错误] ${row.value}`).join('\n')
      return { rows, output, status: `${rows.filter(row => row.ok).length}/${rows.length} 行成功` }
    }
    const result = mode === 'dataurl' && direction === 'decode'
      ? decodeDataUrl(input)
      : { output: convert(input, mode, direction, options) }
    return { ...result, status: `本地转换 · ${(performance.now() - started).toFixed(1)} ms` }
  } catch (error) {
    const location = !batch && locateError(input, mode, direction, options)
    return { error: location || { message: error.message }, status: '请检查输入内容' }
  }
}

export function useConversion(kitRef) {
  const [view, setView] = useState({ input: '', mode: 'base64', direction: 'encode', batch: false })
  const current = useRef(view)
  const revision = useRef(0)
  const timer = useRef(null)

  const cancel = useCallback(() => {
    clearTimeout(timer.current)
    return ++revision.current
  }, [])

  useEffect(() => () => { cancel() }, [cancel])

  const publish = useCallback(next => {
    current.current = next
    setView(next)
    return next
  }, [])

  const change = useCallback((patch, typing = false, force = false) => {
    const token = cancel()
    const { input, mode, direction, batch } = current.current
    const draft = { input, mode, direction, batch, ...patch }
    if (!draft.input || draft.result || (!force && kitRef.current?.settings.liveConversion === false)) return publish(draft)
    const execute = () => {
      if (token !== revision.current) return
      const strictUtf8 = kitRef.current.settings.strictUtf8 !== false
      return publish({ ...draft, result: transform(draft, { strictUtf8 }) })
    }
    if (!typing) return execute()
    if (kitRef.current.settings.liveConversion !== false) timer.current = setTimeout(execute, DEBOUNCE)
    return publish(draft)
  }, [cancel, kitRef, publish])

  const run = useCallback(() => {
    if (current.current.result?.imported) return current.current
    return change({}, false, true)
  }, [change])

  const pickMode = useCallback((mode, input) => {
    const direction = mode === 'jwt' || mode === 'query' ? 'decode' : current.current.direction
    change({ mode, direction, input: input ?? current.current.input })
  }, [change])

  const applyDefault = useCallback(mode => {
    if (revision.current === 0) pickMode(mode)
  }, [pickMode])

  const paste = useCallback(async () => {
    const token = cancel()
    try {
      const input = await kitRef.current.api.clipboard.readText()
      if (token === revision.current) change({ input })
    } catch (error) {
      if (token === revision.current) kitRef.current.toast('无法读取剪贴板：' + error.message, 'error')
    }
  }, [cancel, change, kitRef])

  const importFile = useCallback(async file => {
    const token = cancel()
    if (file.size > FILE_LIMIT) {
      kitRef.current.toast('文件超过 8 MB，无法生成 Data URL', 'error')
      return
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (token !== revision.current) return
      if (bytes.length !== file.size) throw new Error('文件大小已变化，请重新选择')
      const mime = /^[\w.+-]+\/[\w.+-]+$/.test(file.type) ? file.type : guessMime(file.name)
      const output = encodeDataUrl(bytes, mime)
      publish({
        mode: 'dataurl', direction: 'encode', input: '', batch: false,
        result: {
          output, imported: true, status: '已在本地生成 Data URL',
          file: { name: file.name, size: file.size, dataUrl: output },
        },
      })
    } catch (error) {
      if (token === revision.current) kitRef.current.toast('读取文件失败：' + error.message, 'error')
    }
  }, [cancel, kitRef, publish])

  return { view, current, change, pickMode, applyDefault, run, paste, importFile, cancel }
}
