/**
 * 采样数据的客户端状态：订阅后端推送的帧，维护最近一分钟的曲线历史，把数据分发给各页面。
 * 内存约束：曲线只留固定长度，进程表每次整表替换（不累积），历史不在前端缓存。
 */
import { useEffect, useRef, useState } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { backendMethods, call, onBackendExit, onFrame } from './backend'
import { inactive } from './display'
import type { FastFrame, MediumFrame, ProcessSample, SampleInterval } from '../shared/contracts'

/** 窗口左边多留一个采样段，水平平移期间折线不会从左边缘突然消失。 */
export const WINDOW_POINTS = 62

export interface CurveHistory {
  cpu: (number | null)[]
  memPercent: (number | null)[]
  /** 每秒 [读, 写]，任一方向读不到时该分量为 null */
  disk: ([number | null, number | null] | null)[]
  /** 每秒 [收, 发] */
  net: ([number | null, number | null] | null)[]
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
}

const EMPTY_CURVE: CurveHistory = { cpu: [], memPercent: [], disk: [], net: [], gpu: [], at: [] }

export function useSamples(options: { wantProcesses: boolean; hidden: boolean; paused: boolean; intervalMs: SampleInterval }): SampleState {
  const [state, setState] = useState<SampleState>({
    fast: null,
    processes: [],
    processesAt: 0,
    curve: EMPTY_CURVE,
    error: null,
  })
  // 曲线数组放在 ref 里累积，避免每帧都触发一次大对象比较
  const curveRef = useRef<CurveHistory>({ cpu: [], memPercent: [], disk: [], net: [], gpu: [], at: [] })

  useEffect(() => {
    let alive = true
    const offFrame = onFrame(raw => {
      if (!alive) return
      const frame = raw as FastFrame | MediumFrame
      if (frame.tier === 'fast') {
        pushCurve(curveRef.current, frame)
        if (inactive()) return
        setState(prev => ({ ...prev, fast: frame, curve: cloneCurve(curveRef.current), error: null }))
      } else {
        setState(prev => ({ ...prev, processes: frame.processes, processesAt: frame.at }))
      }
    })
    const offExit = onBackendExit(() => {
      if (alive) setState(prev => ({ ...prev, error: '后端已停止，重新打开插件即可恢复' }))
    })
    return () => {
      alive = false
      offFrame()
      offExit()
      void call(backendMethods.sampleStop).catch(() => undefined)
    }
  }, [])

  // 启动前先同步可见性与页签，避免托盘打开性能页时误扫整张进程表。
  useEffect(() => {
    void call(backendMethods.sampleHidden, [options.hidden]).catch(() => undefined)
  }, [options.hidden])

  useEffect(() => {
    void call(backendMethods.sampleProcessesWanted, [options.wantProcesses]).catch(() => undefined)
  }, [options.wantProcesses])

  useEffect(() => {
    let alive = true
    const command = options.paused ? call(backendMethods.sampleStop) : call(backendMethods.sampleStart, [options.intervalMs])
    void command.catch(error => {
      if (alive) setState(prev => ({ ...prev, error: pluginErrorMessage(error, '采样状态更新失败，请重新打开插件。') }))
    })
    return () => { alive = false }
  }, [options.paused, options.intervalMs])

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
  curve.disk.push(read == null && write == null ? null : [read, write])
  const rx = frame.network.receivedBytesPerSec
  const tx = frame.network.sentBytesPerSec
  curve.net.push(rx == null && tx == null ? null : [rx, tx])
  curve.gpu.push(frame.gpu.percent)
  // 隐藏降频或暂停后，窗口以样本时间为准，过期峰值不能继续影响速率图量程。
  let expired = Math.max(0, curve.at.length - WINDOW_POINTS)
  while (expired + 1 < curve.at.length && frame.at - curve.at[expired + 1] > 60_000) expired++
  if (!expired) return
  for (const key of ['at', 'cpu', 'memPercent', 'disk', 'net', 'gpu'] as const) {
    curve[key].splice(0, expired)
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
