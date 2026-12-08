import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  audioHasGaps, canStreamCopy, clipAt, createProject, deleteClip, durationOf, EMPTY_PROJECT,
  findClip, GAP, mergeAdjacent, moveClip, resizeClip, splitClip, timelineLength, totalKept,
  videoHasGaps,
} from '../src/js/model/clips.ts'
import { buildExportPlan, needsReencode } from '../src/js/export/plan.ts'

const near = (actual, number, epsilon = 1e-6) => assert.ok(Math.abs(actual - number) < epsilon, `${actual} ≠ ${number}`)
const project = (video, audio = video, duration = 100) => ({ name: 'a.mp4', duration, video, audio })
const clip = (kind, sourceStart, sourceEnd, timelineStart = sourceStart, id = `${kind}-${sourceStart}`) =>
  ({ id, kind, sourceStart, sourceEnd, timelineStart })

test('createProject 生成一条覆盖全片的视频片段和音频片段', () => {
  const result = createProject('a.mp4', 12.5, true)
  assert.equal(result.video.length, 1)
  assert.equal(result.audio.length, 1)
  assert.equal(result.video[0].sourceStart, 0)
  assert.equal(result.video[0].sourceEnd, 12.5)
  assert.equal(result.duration, 12.5)
  assert.notEqual(result.video[0].id, result.audio[0].id)
})

test('createProject 无音轨时不生成音频片段', () => {
  const result = createProject('a.mp4', 10, false)
  assert.equal(result.audio.length, 0)
})

test('splitClip 在指定时间点把片段一分为二', () => {
  const source = project([clip('video', 0, 100)])
  const { project: next, created } = splitClip(source, 'video', 40)
  assert.equal(next.video.length, 2)
  near(next.video[0].sourceStart, 0)
  near(next.video[0].sourceEnd, 40)
  near(next.video[1].sourceStart, 40)
  near(next.video[1].sourceEnd, 100)
  near(next.video[1].timelineStart, 40)
  assert.equal(created.id, next.video[1].id)
})

test('splitClip 不动另一条轨', () => {
  const source = project([clip('video', 0, 100)], [clip('audio', 0, 100, 0, 'a')])
  const { project: next } = splitClip(source, 'video', 40)
  assert.equal(next.audio.length, 1)
  assert.equal(next.audio[0].id, 'a')
})

test('splitClip 落在空隙时不产生片段', () => {
  const source = project([clip('video', 0, 30), clip('video', 50, 80, 50, 'b')])
  const { project: next, created } = splitClip(source, 'video', 40)
  assert.equal(next, source)
  assert.equal(created, null)
})

test('splitClip 在片段边缘上不切', () => {
  const source = project([clip('video', 10, 60, 10)])
  assert.equal(splitClip(source, 'video', 10).project, source)
  assert.equal(splitClip(source, 'video', 60).project, source)
})

test('deleteClip 删掉片段后，其他片段保持原位置', () => {
  const source = project([clip('video', 0, 30), clip('video', 30, 60, 30, 'b'), clip('video', 60, 90, 60, 'c')])
  const next = deleteClip(source, 'b')
  assert.deepEqual(next.video.map(item => item.id), ['video-0', 'c'])
  assert.equal(next.video[1].timelineStart, 60)
})

test('deleteClip 未知编号时原样返回', () => {
  const source = project([clip('video', 0, 30)])
  assert.equal(deleteClip(source, 'nope'), source)
})

test('moveClip 挪动片段只改时间轴起点，来源区间不变', () => {
  const source = project([clip('video', 0, 30)])
  const next = moveClip(source, 'video-0', 45)
  near(next.video[0].timelineStart, 45)
  near(next.video[0].sourceStart, 0)
  near(next.video[0].sourceEnd, 30)
})

test('moveClip 往左不越过 0，往右不设上限（成片可以比原视频长）', () => {
  const source = project([clip('video', 0, 30)])
  near(moveClip(source, 'video-0', -50).video[0].timelineStart, 0)
  near(moveClip(source, 'video-0', 500).video[0].timelineStart, 500)
})

test('moveClip：前面有邻居时往右挪能正常挪动，不撞上就不受限', () => {
  // 原视频 20 秒，在 8 秒处剪开。第二段长 12 秒，原先从 8 开始
  const cut = splitClip(splitClip(project([clip('video', 0, 20)], [clip('audio', 0, 20, 0, 'a')]), 'video', 8).project, 'audio', 8).project
  const second = cut.video[1]
  near(second.timelineStart, 8)
  // 往右挪 3 秒：和第一段（0-8）不重叠，应该挪到 11
  near(moveClip(cut, second.id, 11).video[1].timelineStart, 11)
  // 挪到很远的地方也可以
  near(moveClip(cut, second.id, 60).video[1].timelineStart, 60)
  // 往左挪到压进第一段：停在第一段的右边缘 8
  near(moveClip(cut, second.id, 2).video[1].timelineStart, 8)
})

test('moveClip 遇到同轨其他片段时贴到它的边缘', () => {
  const a = clip('video', 0, 30)
  const b = clip('video', 30, 60, 30, 'b')
  const source = project([a, b])
  // 往右拖 10 秒会压到 b，退回到 b 的左边缘；但 a 的右边缘和 b 的左边缘本来就相接，没有空间，所以不动
  near(moveClip(source, 'video-0', 10).video[0].timelineStart, 0)
  // b 往右挪出 20 秒空间后，a 可以跟进 20 秒
  const spaced = moveClip(source, 'b', 50)
  near(moveClip(spaced, 'video-0', 10).video[0].timelineStart, 10)
  near(moveClip(spaced, 'video-0', 60).video[0].timelineStart, 20)
})

test('resizeClip 拖右把手改变结尾，来源区间跟着变', () => {
  const source = project([clip('video', 0, 100)])
  const next = resizeClip(source, 'video-0', 'end', 40)
  near(next.video[0].sourceEnd, 40)
  near(next.video[0].timelineStart, 0)
  near(next.video[0].sourceStart, 0)
})

test('resizeClip 拖左把手时来源起点和时间轴起点一起变', () => {
  const source = project([clip('video', 0, 100)])
  const next = resizeClip(source, 'video-0', 'start', 30)
  near(next.video[0].sourceStart, 30)
  near(next.video[0].timelineStart, 30)
  near(next.video[0].sourceEnd, 100)
})

test('resizeClip 保留最短时长', () => {
  const source = project([clip('video', 0, 100)])
  assert.ok(resizeClip(source, 'video-0', 'end', 0.001).video[0].sourceEnd >= GAP.minDuration)
  assert.ok(resizeClip(source, 'video-0', 'start', 99.999).video[0].sourceStart <= 100 - GAP.minDuration)
})

/** 原视频 20 秒的工程：默认时长是 100，这里必须显式传 20 */
const project20 = (video, audio = video) => project(video, audio, 20)

/** 实测时出问题的场景：原视频 20 秒，在 8 秒剪开，第二段挪到时间轴 11-23，中间留 3 秒空隙 */
const withGap = () => {
  const cut = splitClip(project20([clip('video', 0, 20)]), 'video', 8).project
  return moveClip(cut, cut.video[1].id, 11)
}

test('resizeClip 掐尾：空隙够长时可以拖，但不能伸进下一个片段', () => {
  const source = withGap()
  // 空隙是 8-11，拖 2 秒放得下
  near(resizeClip(source, source.video[0].id, 'end', 10).video[0].sourceEnd, 10)
  // 拖到 14 会压到第二段（它从 11 开始），停在 11
  near(resizeClip(source, source.video[0].id, 'end', 14).video[0].sourceEnd, 11)
  // 结果里两段不重叠
  const result = resizeClip(source, source.video[0].id, 'end', 14)
  assert.ok(result.video[0].timelineStart + (result.video[0].sourceEnd - result.video[0].sourceStart) <= result.video[1].timelineStart + GAP.touch)
})

test('resizeClip 掐尾：后面紧跟着片段时一点都拖不动', () => {
  // 原封不动剪开：第一段结尾就是第二段开头，没有空隙
  const cut = splitClip(project20([clip('video', 0, 20)]), 'video', 8).project
  near(resizeClip(cut, cut.video[0].id, 'end', 12).video[0].sourceEnd, 8)
})

test('resizeClip 掐尾：片段是这条轨的最后一段时，最多拖到原视频末尾', () => {
  const cut = splitClip(project20([clip('video', 0, 20)]), 'video', 8).project
  // 第二段来源 8-20，已经是原视频末尾，拖不动
  near(resizeClip(cut, cut.video[1].id, 'end', 30).video[1].sourceEnd, 20)
  // 只留前 6 秒时，可以拖回被删掉的部分，最多到原视频末尾
  const short = project20([clip('video', 0, 6, 0, 'a')])
  near(resizeClip(short, 'a', 'end', 12).video[0].sourceEnd, 12)
  near(resizeClip(short, 'a', 'end', 99).video[0].sourceEnd, 20)
})

test('resizeClip 掐头：不能伸进上一个片段', () => {
  const source = withGap()
  // 第二段时间轴 11-23。掐头会让它的左边缘往左移，最多移到第一段的结尾 8
  const result = resizeClip(source, source.video[1].id, 'start', 2)
  near(result.video[1].timelineStart, 8)
  near(result.video[1].sourceStart, 5)
  // 这条轨的第一段可以一直掐到 0
  const first = resizeClip(source, source.video[0].id, 'start', -5)
  near(first.video[0].timelineStart, 0)
  near(first.video[0].sourceStart, 0)
})

test('resizeClip 拖左把手就是掐头，片段在时间轴上跟着前移', () => {
  const trimmed = resizeClip(project([clip('video', 0, 100)], [clip('audio', 0, 100, 0, 'a')]), 'video-0', 'start', 30)
  near(trimmed.video[0].sourceStart, 30)
  near(trimmed.video[0].timelineStart, 30)
  // 视频轨被掐头、音频轨没动：两条轨保留的区间不一样，要重新编码
  assert.equal(needsReencode(trimmed), true)
  // 声音也掐掉同一段后，两条轨一致，可以直接复制
  const both = resizeClip(trimmed, 'a', 'start', 30)
  near(both.audio[0].sourceStart, 30)
  assert.equal(needsReencode(both), false)
})

test('clipAt 找到覆盖指定时间的片段', () => {
  const a = clip('video', 0, 30)
  const b = clip('video', 40, 70, 40, 'b')
  assert.equal(findClip([a, b], 'b').id, 'b')
  assert.equal(clipAt([a, b], 15)?.id, 'video-0')
  assert.equal(clipAt([a, b], 35), null)
  assert.equal(clipAt([a, b], 50)?.id, 'b')
})

test('videoHasGaps 判断视频轨中间有没有空隙', () => {
  const touching = project([clip('video', 0, 50), clip('video', 50, 100, 50, 'b')])
  const spaced = project([clip('video', 0, 50), clip('video', 60, 100, 60, 'b')])
  assert.equal(videoHasGaps(touching), false)
  assert.equal(videoHasGaps(spaced), true)
  // 结尾没铺满不算空隙
  assert.equal(videoHasGaps(project([clip('video', 0, 50)])), false)
})

test('durationOf 和 timelineLength 按时间轴顺序计算', () => {
  const clips = [clip('video', 60, 100, 60, 'c'), clip('video', 0, 30)]
  near(durationOf(clips), 70)
  near(timelineLength(clips), 100)
  near(totalKept(clips), 70)
})

test('mergeAdjacent 把来源和时间轴都首尾相接的片段合并', () => {
  const merged = mergeAdjacent([clip('video', 0, 30), clip('video', 30, 60, 30, 'b')])
  assert.equal(merged.length, 1)
  near(merged[0].sourceEnd, 60)
  // 来源不连续的不合并
  assert.equal(mergeAdjacent([clip('video', 0, 30), clip('video', 40, 60, 30, 'b')]).length, 2)
})

test('needsReencode：原封不动、掐头去尾、删中间都不需要重新编码', () => {
  assert.equal(needsReencode(project([clip('video', 0, 100)], [clip('audio', 0, 100, 0, 'a')])), false)
  // 删掉中间
  const cut = project([clip('video', 0, 30), clip('video', 60, 100, 30, 'b')], [clip('audio', 0, 30), clip('audio', 60, 100, 30, 'c')])
  assert.equal(needsReencode(cut), false)
})

test('needsReencode：声音和画面错位、两条轨删的不是同一段时需要重新编码', () => {
  // 音频整体后移 5 秒：成片里声音比画面晚 5 秒开始
  assert.equal(needsReencode(project([clip('video', 0, 100)], [clip('audio', 0, 100, 5, 'a')])), true)
  // 视频保留 0-100，音频只保留 0-50：音频删了后半，视频没删，两条轨对不上
  assert.equal(needsReencode(project([clip('video', 0, 100)], [clip('audio', 0, 50, 0, 'a')])), true)
})

test('canStreamCopy 与 needsReencode 相反', () => {
  assert.equal(canStreamCopy(project([clip('video', 0, 100)], [clip('audio', 0, 100, 0, 'a')])), true)
  // 原视频没有音轨，或者声音被全部删掉：视频轨只要没打乱顺序就能直接复制
  assert.equal(canStreamCopy(project([clip('video', 0, 30), clip('video', 40, 70, 40, 'b')], [])), true)
  assert.equal(canStreamCopy(project([clip('video', 0, 100)], [])), true)
})

test('needsReencode：片段顺序被打乱时需要重新编码', () => {
  // 原视频 0-50 的一段被挪到了 50-100 那段的后面：时间轴上的先后和原视频相反
  const reordered = project(
    [clip('video', 50, 100, 0, 'b'), clip('video', 0, 50, 50)],
    [clip('audio', 50, 100, 0, 'c'), clip('audio', 0, 50, 50, 'a')],
  )
  // 两条轨保留的区间和间隔完全一样，但顺序反了，复制不出来
  assert.equal(needsReencode(reordered), true)
})

test('moveClip 腾出空间后可以换位，换位后的工程需要重新编码', () => {
  // 时间轴总长 150，两段各 50：先把前半段挪到 100 之后，再把后半段挪到最前
  const source = project(
    [clip('video', 0, 50), clip('video', 50, 100, 50, 'b')],
    [clip('audio', 0, 50, 0, 'a'), clip('audio', 50, 100, 50, 'c')],
    150,
  )
  const step1 = moveClip(moveClip(source, 'video-0', 100), 'a', 100)
  const step2 = moveClip(moveClip(step1, 'b', 0), 'c', 0)
  assert.deepEqual(step2.video.map(item => [item.sourceStart, item.timelineStart]), [[50, 0], [0, 100]])
  assert.equal(needsReencode(step2), true)
})

test('needsReencode：删掉中间一段后两条轨留白不同也算错位', () => {
  // 视频保留 0-30、60-100；音频只保留 0-30（后半段声音删了）：区间数量不同
  const mismatched = project(
    [clip('video', 0, 30), clip('video', 60, 100, 30, 'b')],
    [clip('audio', 0, 30, 0, 'a')],
  )
  assert.equal(needsReencode(mismatched), true)
})

test('buildExportPlan 按时间轴顺序输出两条轨的区间，成片位置紧凑排列', () => {
  const source = project(
    [clip('video', 60, 100, 30, 'c'), clip('video', 0, 30)],
    [clip('audio', 10, 40, 0, 'a'), clip('audio', 60, 90, 60, 'b')],
  )
  const plan = buildExportPlan(source)
  assert.deepEqual(plan.video.map(item => [item.sourceStart, item.sourceEnd, item.timelineStart]), [[0, 30, 0], [60, 100, 30]])
  // 音频第二段在时间轴上从 60 开始，前面有 20 秒空隙；成片把空隙压掉，它紧跟在 30 秒长度的第一段后面
  assert.deepEqual(plan.audio.map(item => [item.sourceStart, item.sourceEnd, item.timelineStart]), [[10, 40, 0], [60, 90, 30]])
})

test('buildExportPlan 合并首尾相接的片段，减少切口数量', () => {
  const source = project([clip('video', 0, 30), clip('video', 30, 60, 30, 'b'), clip('video', 90, 120, 60, 'c')])
  const plan = buildExportPlan(source)
  assert.equal(plan.video.length, 2)
  near(plan.video[0].sourceEnd, 60)
})

test('buildExportPlan 丢掉过短的片段', () => {
  const source = project([clip('video', 0, 0.01)])
  assert.equal(buildExportPlan(source).video.length, 0)
})

test('audioHasGaps 只看音频轨', () => {
  const spaced = project([clip('video', 0, 100)], [clip('audio', 0, 10, 0, 'a'), clip('audio', 30, 40, 30, 'b')])
  const solid = project([clip('video', 0, 100)], [clip('audio', 0, 100, 0, 'a')])
  assert.equal(audioHasGaps(spaced), true)
  assert.equal(audioHasGaps(solid), false)
})

test('EMPTY_PROJECT 是空的', () => {
  assert.equal(EMPTY_PROJECT.duration, 0)
  assert.equal(EMPTY_PROJECT.video.length, 0)
  assert.equal(EMPTY_PROJECT.audio.length, 0)
})
