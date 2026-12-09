/**
 * 采样数据的客户端状态：订阅后端推送的帧，维护最近 60 个点的曲线历史，把数据分发给各页面。
 * 内存约束：曲线只留固定长度，进程表每次整表替换（不累积），历史不在前端缓存。
 */
import { useEffect, useRef, useState } from 'react'
import { backendMethods, call, onBackendExit, onFrame } from './backend'
import type { FastFrame, MediumFrame, ProcessSample } from '../shared/contracts'

/** 曲线保留的点数。1 秒一帧时正好一分钟，与参考图的时间窗一致 */
export const WINDOW_POINTS = 60

export interface CurveHistory {
  cpu: (number | null)[]
  memPercent: (number | null)[]
  /** 每秒 [读, 写]，任一方向读不到时该分量为 null */
  disk: ([number, number] | null)[]
  /** 每秒 [收, 发] */
  net: ([number, number] | null)[]
  gpu: (number | null)[]
  /** 每帧的时间戳，和上面几条曲线一一对应 */
  at: number[]
}

export interface SampleState {
  fast: FastFrame | null
  processes: ProcessSample[]
  processesAt: number
  curve: CurveHistory
  /** 后端连不上时的错误信息 */
  error: string | null
  /** 收到过至少一帧 */
  ready: boolean
}

const EMPTY_CURVE: CurveHistory = { cpu: [], memPercent: [], disk: [], net: [], gpu: [], at: [] }

export function useSamples(options: { wantProcesses: boolean }): SampleState {
  const [state, setState] = useState<SampleState>({
    fast: null,
    processes: [],
    processesAt: 0,
    curve: EMPTY_CURVE,
    error: null,
    ready: false,
  })
  // 曲线数组放在 ref 里累积，避免每帧都触发一次大对象比较
  const curveRef = useRef<CurveHistory>({ cpu: [], memPercent: [], disk: [], net: [], gpu: [], at: [] })
  const wantRef = useRef(options.wantProcesses)
  wantRef.current = options.wantProcesses

  useEffect(() => {
    let alive = true
    const offFrame = onFrame(raw => {
      if (!alive) return
      const frame = raw as FastFrame | MediumFrame
      if (frame.tier === 'fast') {
        pushCurve(curveRef.current, frame)
        setState(prev => ({ ...prev, fast: frame, curve: cloneCurve(curveRef.current), error: null, ready: true }))
      } else {
        setState(prev => ({ ...prev, processes: frame.processes, processesAt: frame.at }))
      }
    })
    const offExit = onBackendExit(() => {
      if (alive) setState(prev => ({ ...prev, error: '后端已停止，重新打开插件即可恢复' }))
    })
    // 启动采样；失败时把原因显示出来，不白屏
    void (async () => {
      try {
        await call(backendMethods.hello)
        await call(backendMethods.sampleStart)
        await call(backendMethods.sampleProcessesWanted, [wantRef.current])
      } catch (error) {
        if (alive) setState(prev => ({ ...prev, error: error instanceof Error ? error.message : String(error) }))
      }
    })()
    // 页面可见性变化通知后端降频
    const onVisibility = () => {
      void call(backendMethods.sampleHidden, [document.hidden]).catch(() => undefined)
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      alive = false
      offFrame()
      offExit()
      document.removeEventListener('visibilitychange', onVisibility)
      void call(backendMethods.sampleStop).catch(() => undefined)
    }
  }, [])

  // 当前是否在看进程表变化时通知后端，不看就停扫进程列表
  useEffect(() => {
    void call(backendMethods.sampleProcessesWanted, [options.wantProcesses]).catch(() => undefined)
  }, [options.wantProcesses])

  return state
}

function pushCurve(curve: CurveHistory, frame: FastFrame): void {
  curve.at.push(frame.at)
  curve.cpu.push(frame.cpu.percent)
  const total = frame.memory.totalBytes
  const used = frame.memory.usedBytes
  curve.memPercent.push(total && used != null ? (used / total) * 100 : null)
  const read = frame.disk.readBytesPerSec
  const write = frame.disk.writeBytesPerSec
  curve.disk.push(read == null && write == null ? null : [read ?? 0, write ?? 0])
  const rx = frame.network.receivedBytesPerSec
  const tx = frame.network.sentBytesPerSec
  curve.net.push(rx == null && tx == null ? null : [rx ?? 0, tx ?? 0])
  curve.gpu.push(frame.gpu.percent)
  // 超出窗口就从头截掉，数组长度固定
  for (const key of ['at', 'cpu', 'memPercent', 'disk', 'net', 'gpu'] as const) {
    const list = curve[key]
    if (list.length > WINDOW_POINTS) list.splice(0, list.length - WINDOW_POINTS)
  }
}

function cloneCurve(curve: CurveHistory): CurveHistory {
  return {
    at: [...curve.at],
    cpu: [...curve.cpu],
    memPercent: [...curve.memPercent],
    disk: [...curve.disk],
    net: [...curve.net],
    gpu: [...curve.gpu],
  }
}
