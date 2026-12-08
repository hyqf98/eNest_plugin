/**
 * 导出计划：把时间轴上的片段整理成导出引擎能直接执行的区间列表。
 *
 * 成片时间轴一律从 0 开始紧凑排列，时间轴上片段之间的空隙在导出时被压掉。
 * 区间的整理规则和「能不能直接复制」的判定共用 clips.ts 里的 keptRanges。
 */

import type { ExportPlanSegment, Project } from '../../shared/contracts'
import { GAP, keptRanges } from '../model/clips.ts'

export function buildExportPlan(project: Project): { video: ExportPlanSegment[]; audio: ExportPlanSegment[] } {
  const compact = (clips: Parameters<typeof keptRanges>[0]): ExportPlanSegment[] => {
    const result: ExportPlanSegment[] = []
    let cursor = 0
    for (const range of keptRanges(clips)) {
      const length = range.sourceEnd - range.sourceStart
      if (length < GAP.minDuration) continue
      result.push({ sourceStart: range.sourceStart, sourceEnd: range.sourceEnd, timelineStart: cursor })
      cursor += length
    }
    return result
  }
  return { video: compact(project.video), audio: compact(project.audio) }
}

export { canStreamCopy, needsReencode } from '../model/clips.ts'
