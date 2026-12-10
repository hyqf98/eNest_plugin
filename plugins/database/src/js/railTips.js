/**
 * railTips — 左右工具竖条（.ide-rail-button）的悬停/聚焦名称提示。
 *
 * 提示节点挂在 body 上：竖条自身 overflow:hidden，放在内部会被裁掉。
 * 左侧往右弹、右侧往左弹，并夹在视口内。收起态下竖条是唯一入口，
 * 名称必须始终可见，所以这里不因折叠状态跳过（导航 flyout 只挂在收起钮上，
 * 由 skip 回调单独排除）。
 */
const RAIL_BUTTON = '.ide-rail-button'

/** 挂一条竖条的提示。返回解绑函数；side 决定提示弹在哪一侧。 */
export function bindRailTips(rail, { side = 'right', skip } = {}) {
  if (!rail) return () => {}
  const tip = document.createElement('div')
  tip.className = 'nav-rail-tooltip'
  tip.setAttribute('role', 'tooltip')
  tip.hidden = true
  document.body.append(tip)
  let described = null

  const hide = () => {
    tip.hidden = true
    if (described) { described.removeAttribute('aria-describedby'); described = null }
  }
  const show = (button) => {
    const label = button.getAttribute('aria-label') || button.getAttribute('title') || ''
    if (!label || skip?.(button)) { hide(); return }
    tip.textContent = label
    tip.hidden = false
    if (described !== button) {
      described?.removeAttribute('aria-describedby')
      button.setAttribute('aria-describedby', tip.id = tip.id || `rail-tip-${Math.random().toString(36).slice(2, 8)}`)
      described = button
    }
    const rect = button.getBoundingClientRect()
    const gap = 9, pad = 6
    const left = side === 'left'
      ? Math.max(pad, rect.left - tip.offsetWidth - gap)
      : Math.min(rect.right + gap, window.innerWidth - tip.offsetWidth - pad)
    const top = Math.max(pad, Math.min(rect.top + (rect.height - tip.offsetHeight) / 2, window.innerHeight - tip.offsetHeight - pad))
    tip.style.left = `${Math.round(left)}px`
    tip.style.top = `${Math.round(top)}px`
  }
  const onOver = (event) => {
    const button = event.target?.closest?.(RAIL_BUTTON)
    if (button) show(button)
  }
  const onOut = (event) => {
    const button = event.target?.closest?.(RAIL_BUTTON)
    if (button && !button.contains(event.relatedTarget)) hide()
  }

  rail.addEventListener('pointerover', onOver)
  rail.addEventListener('pointerout', onOut)
  rail.addEventListener('focusin', onOver)
  rail.addEventListener('focusout', hide)
  rail.addEventListener('click', hide)
  return () => {
    rail.removeEventListener('pointerover', onOver)
    rail.removeEventListener('pointerout', onOut)
    rail.removeEventListener('focusin', onOver)
    rail.removeEventListener('focusout', hide)
    rail.removeEventListener('click', hide)
    hide()
    tip.remove()
  }
}
