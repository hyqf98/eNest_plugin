/**
 * 历史分桶测试：把大量采样帧压成固定数量的点，供曲线绘制。
 * 分桶算错会让历史曲线整体偏移或出现空桶断线，所以单独验证。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const out = mkdtempSync(join(tmpdir(), 'sysguard-history-'))
await build({
  entryPoints: [new URL('../backend/history/store.ts', import.meta.url).pathname],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  outdir: out,
  logLevel: 'error',
})
const { bucketize } = await import(pathToFileURL(join(out, 'store.js')).href)

const frame = (at, cpu, memUsed = null) => ({
  at,
  cpu,
  memUsed,
  diskR: null,
  diskW: null,
  netRx: null,
  netTx: null,
  gpu: null,
  top: [],
})

test('空输入返回空数组，桶数无效也不抛错', () => {
  assert.deepEqual(bucketize([], 10), [])
  assert.deepEqual(bucketize([frame(0, 10)], 0), [])
})

test('桶数等于帧数时每帧各自成桶，中心时间落在各自区间', () => {
  const frames = [frame(0, 10), frame(1000, 20), frame(2000, 30), frame(3000, 40)]
  const result = bucketize(frames, 4)
  assert.equal(result.length, 4)
  assert.deepEqual(result.map(point => point.cpu), [10, 20, 30, 40])
  // 每个桶时间取区间中点，落在相邻两帧之间
  assert.ok(result[0].at >= 0 && result[0].at <= 1000)
  assert.ok(result[3].at <= 3000)
})

test('同一桶内多帧取平均', () => {
  const frames = [frame(0, 10), frame(500, 20), frame(950, 30), frame(2000, 40)]
  const result = bucketize(frames, 2)
  assert.equal(result.length, 2)
  // 桶宽 1000ms，前三帧都落在第一个桶（0/500/950），取平均 (10+20+30)/3 = 20
  assert.equal(result[0].cpu, 20)
  assert.equal(result[1].cpu, 40)
})

test('空桶保持 null，不拿前后值填充', () => {
  const frames = [frame(0, 10), frame(3000, 40)]
  const result = bucketize(frames, 4)
  assert.equal(result[0].cpu, 10)
  assert.equal(result[3].cpu, 40)
  // 中间两个桶没有帧，必须是 null，曲线上断开而不是连线穿过
  assert.equal(result[1].cpu, null)
  assert.equal(result[2].cpu, null)
})

test('乱序输入会先按时间排序再分桶', () => {
  const frames = [frame(3000, 40), frame(0, 10), frame(2000, 30), frame(1000, 20)]
  const result = bucketize(frames, 4)
  assert.deepEqual(result.map(point => point.cpu), [10, 20, 30, 40])
})

test('所有帧同一时刻时桶时间等于该时刻，不出现 NaN', () => {
  const frames = [frame(5000, 10), frame(5000, 20)]
  const result = bucketize(frames, 3)
  assert.equal(result.length, 3)
  for (const point of result) {
    assert.ok(Number.isFinite(point.at), '桶时间必须是有限数')
    assert.equal(point.at, 5000)
  }
  assert.equal(result[0].cpu, 15)
})
