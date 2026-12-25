/** 实时页和设置页共享同一组显示选项。 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Select, Switch } from '../ui/index.jsx'
import { SAMPLE_INTERVALS_MS, sampleInterval } from '../shared/contracts'
import { currentDisplay, FRAME_RATES, inactive, motionReduced, saveDisplay, subscribeDisplay, type DisplayOptions } from './display'

/** 只在进入前台和换屏后取一小段浏览器刷新间隔，显示估计值。随屏档直接跟随刷新回调。 */
function useScreenRate(active: boolean) {
  const [rate, setRate] = useState<number | null>(null)
  useEffect(() => {
    if (!active) { setRate(null); return }
    let frame = 0
    function measure() {
      cancelAnimationFrame(frame)
      const gaps: number[] = []
      let last = 0
      function tick(now: number) {
        if (last) gaps.push(now - last)
        last = now
        if (gaps.length < 25) frame = requestAnimationFrame(tick)
        else {
          const median = gaps.sort((a, b) => a - b)[12]
          setRate(median > 0 && median < 100 ? Math.round(1000 / median) : null)
        }
      }
      frame = requestAnimationFrame(tick)
    }
    measure()
    const screen = window.screen as Screen & Partial<EventTarget>
    screen.addEventListener?.('change', measure)
    return () => {
      cancelAnimationFrame(frame)
      screen.removeEventListener?.('change', measure)
    }
  }, [active])
  return rate
}

const intervals = SAMPLE_INTERVALS_MS.map(ms => ({ value: String(ms), label: '每 ' + ms / 1000 + ' 秒刷新' }))

export function MotionControls() {
  const options = useSyncExternalStore(subscribeDisplay, currentDisplay)
  const reduced = useSyncExternalStore(subscribeDisplay, motionReduced)
  const hidden = useSyncExternalStore(subscribeDisplay, inactive)
  const rate = useScreenRate(options.animate && !hidden && !reduced)
  const automatic = rate ? '随屏最高 · 约 ' + rate + ' 帧/秒' : '跟随屏幕最高刷新率'
  const choices = FRAME_RATES.map(value => ({ value: String(value), label: value ? value + ' 帧/秒' : automatic }))
  const [error, setError] = useState(false)
  function update(patch: Partial<DisplayOptions>) {
    setError(false)
    void saveDisplay(patch).catch(() => setError(true))
  }
  return (
    <div className="tm-motion">
      {error && <span role="alert">保存失败，请重试</span>}
      <Select ariaLabel="数据刷新间隔" options={intervals} value={String(options.intervalMs)} className="tm-rate" minWidth={100}
        hint={undefined} onChange={(value: string) => update({ intervalMs: sampleInterval(Number(value)) })} />
      <Select ariaLabel="动画帧率" options={choices} value={String(options.fps)} className="tm-rate" minWidth={124}
        hint={undefined} onChange={(value: string) => update({ fps: Number(value) })} />
      <label className="tm-toggle" title={reduced ? '偏好已保留。系统减少动态效果或主题动画为低档时，曲线只随采样更新。' : undefined}>
        <Switch aria-label="动画效果" checked={options.animate}
          onCheckedChange={(animate: boolean) => update({ animate })} />
        {reduced && options.animate ? '动画已暂停' : '动画'}
      </label>
    </div>
  )
}
