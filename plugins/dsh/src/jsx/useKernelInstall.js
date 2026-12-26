import { useCallback, useEffect, useRef } from 'react'
import { startActivity } from '@enest/plugin-kit/activity'

/** 首次安装与版本管理共用安装任务。水滴屏只接收进度值，安装日志留在管理中心。 */
export function useKernelInstall() {
  const operation = useRef(null)
  useEffect(() => {
    const unsubscribe = window.DshApi.onDshEvent(event => {
      if (event.type !== 'runtime-progress') return
      operation.current?.update(Number.isFinite(event.percent) ? event.percent / 100 : null)
    })
    return () => {
      unsubscribe()
      operation.current?.end()
      operation.current = null
    }
  }, [])

  return useCallback(async (action, version) => {
    if (operation.current) throw new Error('已有内核安装任务，请等待完成。')
    const task = startActivity('内核安装')
    operation.current = task
    try {
      await window.DshApi.call(action, { version })
      task.end('success')
    } catch (error) {
      task.end(error?.name === 'AbortError' ? 'cancelled' : 'error')
      throw error
    } finally {
      operation.current = null
    }
  }, [])
}
