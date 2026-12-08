/**
 * 编辑器状态：当前素材、工程、播放头、选中片段、撤销重做。
 *
 * 剪辑操作都走 apply()：先记一步撤销快照，再替换工程。
 * 撤销栈存整份工程快照，片段数量很少（几十个），比存操作步骤简单也不容易出错。
 * 工程和撤销栈放在同一个 state 里一次更新，避免分两次设置时中间状态不一致。
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ClipKind, MediaInfo, Project, SourceFile } from '../shared/contracts'
import { createProject, deleteClip, EMPTY_PROJECT, moveClip, resizeClip, splitClip } from './model/clips.ts'

/** 撤销栈上限 */
const HISTORY_LIMIT = 50

interface Editing {
  project: Project
  /** 从近到远：最后一项是上一个状态 */
  past: Project[]
  /** 从近到远：第一项是下一个状态 */
  future: Project[]
}

const EMPTY_EDITING: Editing = { project: EMPTY_PROJECT, past: [], future: [] }

export interface LoadedMedia {
  mediaId: string
  /** 回环服务上的视频地址，<video> 的 src */
  videoUrl: string
  /** 缩略图地址前缀，后面拼秒数；空字符串表示没有（没装 ffmpeg） */
  thumbsUrl: string
  /** 缩略图每格宽度（像素） */
  thumbWidth: number
  /** 整段波形图的地址；空字符串表示没有 */
  waveformUrl: string
  info: MediaInfo
  file: SourceFile
}

export function useEditorState() {
  const [editing, setEditing] = useState<Editing>(EMPTY_EDITING)
  const [media, setMedia] = useState<LoadedMedia | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [playhead, setPlayhead] = useState(0)

  /** 载入一个素材：建初始工程、清空撤销栈 */
  const load = useCallback((loaded: LoadedMedia, initial?: Project) => {
    const project = initial ?? createProject(loaded.file.name, loaded.info.duration, loaded.info.hasAudio)
    setMedia(loaded)
    setEditing({ project, past: [], future: [] })
    setSelectedId(null)
    setPlayhead(0)
  }, [])

  const close = useCallback(() => {
    setMedia(null)
    setEditing(EMPTY_EDITING)
    setSelectedId(null)
    setPlayhead(0)
  }, [])

  /** 用一个纯函数改工程，并记一步撤销；函数返回原对象时不算改动 */
  const apply = useCallback((transform: (current: Project) => Project) => {
    setEditing(current => {
      const next = transform(current.project)
      if (next === current.project) return current
      return { project: next, past: [...current.past, current.project].slice(-HISTORY_LIMIT), future: [] }
    })
  }, [])

  const undo = useCallback(() => {
    setEditing(current => {
      const previous = current.past[current.past.length - 1]
      if (!previous) return current
      return { project: previous, past: current.past.slice(0, -1), future: [current.project, ...current.future] }
    })
    setSelectedId(null)
  }, [])

  const redo = useCallback(() => {
    setEditing(current => {
      const [next, ...rest] = current.future
      if (!next) return current
      return { project: next, past: [...current.past, current.project], future: rest }
    })
    setSelectedId(null)
  }, [])

  // 工程变化后，选中的片段可能已经不存在
  useEffect(() => {
    if (!selectedId) return
    const { project } = editing
    if (!project.video.some(clip => clip.id === selectedId) && !project.audio.some(clip => clip.id === selectedId)) setSelectedId(null)
  }, [editing, selectedId])

  const project = editing.project
  // 原视频有没有音轨以素材信息为准：声音被全删后，重置时还要能恢复出来
  const hasAudio = media?.info.hasAudio ?? false
  const actions = useMemo(() => ({
    split: (kind: ClipKind, time: number) => apply(current => splitClip(current, kind, time).project),
    /** 两条轨在同一点一起剪开。必须在一次 apply 里做完，否则撤销时要按两次 */
    splitBoth: (time: number) => apply(current => {
      const video = splitClip(current, 'video', time).project
      return splitClip(video, 'audio', time).project
    }),
    remove: (id: string) => {
      apply(current => deleteClip(current, id))
      setSelectedId(null)
    },
    move: (id: string, start: number) => apply(current => moveClip(current, id, start)),
    resize: (id: string, edge: 'start' | 'end', time: number) => apply(current => resizeClip(current, id, edge, time)),
    /** 恢复成整段原视频 */
    reset: () => apply(current => createProject(current.name, current.duration, hasAudio)),
  }), [apply, hasAudio])

  return {
    project, media, selectedId, playhead,
    setSelectedId, setPlayhead,
    load, close, apply, undo, redo, actions,
    canUndo: editing.past.length > 0,
    canRedo: editing.future.length > 0,
  }
}

export type EditorState = ReturnType<typeof useEditorState>
