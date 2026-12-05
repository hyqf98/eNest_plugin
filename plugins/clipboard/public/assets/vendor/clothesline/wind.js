/** 展开时由 CSS 连续驱动风摆；收起、隐藏窗口或减少动态时卸下动画，不用定时器吹风。 */
const strengths = {
  off: { angle: 0, lift: 0 },
  gentle: { angle: 7, lift: 3, period: 6800 },
  strong: { angle: 12, lift: 5, period: 5400 }
}

export function clotheslineWind(scene, onChange) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)'), cord = scene.querySelector('#cord')
  let wanted = 'off', current = 'off', away = false

  function sync() {
    const next = away || document.hidden || reduced.matches ? 'off' : wanted
    if (next === current) return
    current = next
    if (next !== 'off') {
      const { angle, lift, period } = strengths[next]
      scene.style.setProperty('--wind-angle', `${angle}deg`)
      scene.style.setProperty('--wind-lift', String(lift))
      scene.style.setProperty('--wind-period', `${period}ms`)
    }
    scene.classList.toggle('breezy', next !== 'off')
    if (!away && !document.hidden) onChange()
  }
  // 新挂上的夹点接入绳腹正在播放的升降相位，不重启整根绳，也不用逐帧对齐。
  scene.addEventListener('animationstart', event => {
    if (event.animationName !== 'peg-lift') return
    const start = cord.getAnimations()[0]?.startTime
    const lift = event.target.getAnimations().find(animation => animation.animationName === 'peg-lift')
    if (start != null && lift && lift.startTime !== start) lift.startTime = start
  })
  reduced.addEventListener('change', sync)
  document.addEventListener('visibilitychange', sync)
  window.addEventListener('pagehide', () => { away = true; sync() })
  window.addEventListener('pageshow', () => { away = false; sync() })
  return {
    set(value) { wanted = Object.hasOwn(strengths, value) ? value : 'off'; sync() },
    get strength() { return strengths[current] }
  }
}

/** 静止外框加上摆锤能扫到的范围，只在布局或风档变化时交给宿主，不逐帧测量。 */
export function hangerRegion(holder, { angle, lift }) {
  const rect = holder.getBoundingClientRect(), rest = parseFloat(holder.style.getPropertyValue('--rest'))
  const turn = angle * Number(holder.style.getPropertyValue('--sail'))
  const reach = degrees => Math.sin(Math.max(0, degrees) * Math.PI / 180)
  const left = reach(rest + turn * .5), right = reach(turn - rest), height = rect.height + 6
  const padLeft = Math.ceil(4 + height * left), padRight = Math.ceil(4 + height * right)
  const vertical = Math.ceil(4 + rect.width / 2 * Math.max(left, right))
  return { x: Math.floor(rect.x) - padLeft, y: Math.floor(rect.y) - vertical - lift,
    width: Math.ceil(rect.right) - Math.floor(rect.x) + padLeft + padRight, height: Math.ceil(rect.bottom) - Math.floor(rect.y) + 2 * vertical + 2 * lift }
}
