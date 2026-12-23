/**
 * A2uiSurfaceView.jsx — A2UI surface 的可复用展示层。
 *
 * 只负责订阅同一会话 host、查找 surface 和注入交互上下文，不创建 MessageProcessor。
 * 助手消息、主工作区或只读浮层可以同时挂载同一 host 下的 surface；写操作确认仍经
 * 原会话的 approval，预览态不提供直接执行入口。
 */

import { Component, useCallback, useMemo, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { A2uiSurface } from '@a2ui/react'
import { InteractionContext } from './InteractionCards.jsx'

function surfaceKey(surfaceId, componentId) {
  return JSON.stringify([surfaceId, componentId])
}

/**
 * 单个 surface 的错误边界。没有它，任何一张卡片渲染时抛错，React 都会把整个消息区卸载——
 * 用户看到的是对话突然变空白，而对话循环还卡在等这张卡的确认上。有了边界，坏掉的只是这一张卡。
 */
export class SurfaceBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { failed: false }
  }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error, info) {
    const { surfaceId, onError } = this.props
    // 交给宿主记录（面板会写日志），边界自己不吞掉错误信息
    onError?.({ surfaceId, error, info })
    console.error('[ai-assistant] surface 渲染失败', surfaceId, error, info?.componentStack)
  }

  render() {
    const { surfaceId, children, fallback } = this.props
    if (!this.state.failed) return children
    if (fallback !== undefined) return fallback
    return (
      <div className="dbai-surface-failed" role="status" data-surface-id={surfaceId || ''}>
        这一块内容没能显示出来，其他对话不受影响。
      </div>
    )
  }
}

function normalizeQuestionStatuses(questionStatuses) {
  if (questionStatuses instanceof Map) return questionStatuses
  if (!questionStatuses || typeof questionStatuses !== 'object') return new Map()
  return new Map(Object.entries(questionStatuses))
}

/** 从持久化会话中提取已经回答或跳过的追问，供消息区和复用视图共享。 */
export function questionStatusesFromMessages(messages) {
  const receipts = (messages || []).map((message) => message?.questionReceipt).filter(Boolean)
  return new Map(receipts.map(({ surfaceId, componentId, status }) => [
    surfaceKey(surfaceId, componentId),
    status
  ]))
}

/** 会话原生的交互上下文：追问写回宿主，写操作确认只从宿主取当前待确认项。 */
export function createA2uiInteraction({ host, busy = false, questionStatuses } = {}) {
  const statuses = normalizeQuestionStatuses(questionStatuses)
  return {
    busy: !!busy,
    getApproval: (surfaceId) => host?.getApproval?.(surfaceId),
    submitQuestion: (surfaceId, componentId, context) =>
      host?.submitQuestion?.(surfaceId, componentId, context) === true,
    questionStatus: (surfaceId, componentId) =>
      statuses.get(surfaceKey(surfaceId, componentId))
  }
}

/**
 * 只读预览上下文：能展示 pending 状态和既有追问结果，不能直接确认写入或提交追问。
 * 浮层或主区预览必须把用户带回原会话完成交互。
 */
export function createA2uiPreviewInteraction({ host, questionStatuses } = {}) {
  const statuses = normalizeQuestionStatuses(questionStatuses)
  return {
    previewOnly: true,
    busy: false,
    getApproval: () => undefined,
    hasPendingApproval: (surfaceId) => !!host?.getApproval?.(surfaceId),
    submitQuestion: () => false,
    questionStatus: (surfaceId, componentId) =>
      statuses.get(surfaceKey(surfaceId, componentId))
  }
}

function useHostRevision(host, enabled) {
  const subscribe = useCallback((notify) => {
    if (!enabled || !host?.subscribe) return () => {}
    const unsubscribe = host.subscribe(notify)
    return () => { unsubscribe?.() }
  }, [enabled, host])
  const getSnapshot = useCallback(
    () => (enabled ? host?.getRevision?.() ?? 0 : 0),
    [enabled, host]
  )
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

function InteractionScope({ interaction, children }) {
  if (!interaction) return children
  return <InteractionContext.Provider value={interaction}>{children}</InteractionContext.Provider>
}

function useSurfaceInteraction(host, interaction, questionStatuses) {
  const preview = useMemo(
    () => createA2uiPreviewInteraction({ host, questionStatuses }),
    [host, questionStatuses]
  )
  return interaction === undefined ? preview : interaction
}

function SurfaceListContent({ host, ids, className }) {
  const revision = useHostRevision(host, !!host && Array.isArray(ids) && ids.length > 0)
  const [expanded, setExpanded] = useState(false)
  const surfaces = useMemo(() => {
    if (!host || !Array.isArray(ids) || !ids.length) return []
    const all = host.getSurfaces()
    const byId = new Map(all.map((surface) => [surface.id, surface]))
    return ids.map((id) => byId.get(id)).filter(Boolean)
  }, [host, ids, revision])

  if (!surfaces.length) return null
  const visible = expanded ? surfaces : surfaces.slice(0, 2)
  return (
    <div className={['dbai-surfaces', className].filter(Boolean).join(' ')} data-a2ui-host={host.id}>
      {visible.map((surface) => (
        <SurfaceBoundary key={surface.id} surfaceId={surface.id} onError={host?.onSurfaceError}>
          <A2uiSurface surface={surface} />
        </SurfaceBoundary>
      ))}
      {surfaces.length > 2 ? (
        <button type="button" className="dbai-surfaces-more" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
          {expanded ? '收起分析' : `查看全部分析（${surfaces.length}）`}
        </button>
      ) : null}
    </div>
  )
}

/** 渲染指定会话 host 中一组 surface；host 必须在调用方按会话复用。 */
export function A2uiSurfaceList({
  host,
  ids,
  interaction,
  questionStatuses,
  className = ''
}) {
  const contextValue = useSurfaceInteraction(host, interaction, questionStatuses)
  return (
    <InteractionScope interaction={contextValue}>
      <SurfaceListContent host={host} ids={ids} className={className} />
    </InteractionScope>
  )
}

function SingleSurfaceContent({ host, surface, surfaceId, className }) {
  const lookup = !surface
  const revision = useHostRevision(host, lookup && !!host && !!surfaceId)
  const resolved = useMemo(() => {
    if (surface) return surface
    if (!host || !surfaceId) return null
    return host.getSurfaces().find((entry) => entry.id === surfaceId) || null
  }, [host, revision, surface, surfaceId])

  if (!resolved) return null
  return (
    <div
      className={['dbai-surfaces', 'dbai-surfaces--single', className].filter(Boolean).join(' ')}
      data-a2ui-host={host?.id || ''}
    >
      <SurfaceBoundary surfaceId={resolved.id} onError={host?.onSurfaceError}>
        <A2uiSurface surface={resolved} />
      </SurfaceBoundary>
    </div>
  )
}

/** 渲染单个 surface；已有 surface 对象时可跳过 ID 查找，仍不创建新 host。 */
export function A2uiSurfaceView({
  host,
  surface,
  surfaceId,
  interaction,
  questionStatuses,
  className = ''
}) {
  const contextValue = useSurfaceInteraction(host, interaction, questionStatuses)
  return (
    <InteractionScope interaction={contextValue}>
      <SingleSurfaceContent
        host={host}
        surface={surface}
        surfaceId={surfaceId}
        className={className}
      />
    </InteractionScope>
  )
}

function mountReactiveView(container, getProps, View) {
  const root = createRoot(container)
  let props = getProps()
  const render = () => root.render(<View {...props} />)
  render()
  return {
    update(next) {
      props = { ...props, ...next }
      render()
    },
    unmount() {
      root.unmount()
    }
  }
}

/** 供命令式主区或浮层挂载单个 surface，传入的 host 必须来自原会话。 */
export function mountA2uiSurfaceView(container, getProps) {
  return mountReactiveView(container, getProps, A2uiSurfaceView)
}

/** 供命令式主区或浮层挂载 surface 列表，传入的 host 必须来自原会话。 */
export function mountA2uiSurfaceList(container, getProps) {
  return mountReactiveView(container, getProps, A2uiSurfaceList)
}
