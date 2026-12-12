/** 面板和两种导出引擎共用成片轨道。静音只影响视频，剪掉的空隙不计入时长。 */
import type { ExportPlanSegment, ExportSettings } from './contracts.ts'

interface Tracks {
  video: ExportPlanSegment[]
  audio: ExportPlanSegment[]
}

function endOf(track: ExportPlanSegment[]): number {
  return track.reduce((end, segment) => Math.max(end, segment.timelineStart + segment.sourceEnd - segment.sourceStart), 0)
}

export function exportTracks(plan: Tracks, settings: ExportSettings) {
  const audioOnly = settings.format === 'mp3'
  const video = audioOnly ? [] : plan.video
  const audio = audioOnly || !settings.mute ? plan.audio : []
  const duration = audioOnly ? endOf(audio) : video.length ? Math.max(endOf(video), endOf(audio)) : 0
  return { video, audio, duration }
}
