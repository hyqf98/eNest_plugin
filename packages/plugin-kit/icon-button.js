/**
 * icon-button.js — 生成图标按钮的 DOM 帮手。图标来自 icons.js，悬停提示来自 menus.js；
 * 只在有标准语义的动作用图标按钮，主操作仍用带文字的 .pk-btn。
 */
import { pkIcon } from './icons.js'
import { mountIconHint } from './menus.js'

/**
 * 生成一个图标按钮元素；label 同时写 aria-label / title 并挂提示。
 * tone='danger' 走危险色；size 可为 'sm' | 'lg' 或像素值。
 */
export function createIconButton({ name, label, tone, size, onClick } = {}) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'pk-iconbtn'
  if (size === 'sm' || size === 'lg') button.classList.add(`pk-iconbtn--${size}`)
  else if (Number.isFinite(size)) {
    button.style.width = `${size}px`
    button.style.height = `${size}px`
  }
  button.setAttribute('aria-label', label ?? '')
  button.title = label ?? ''
  if (tone === 'danger') button.dataset.tone = 'danger'
  button.innerHTML = pkIcon(name)
  if (onClick) button.addEventListener('click', onClick)
  // 按钮有可读 label 时才挂提示；dispose 交给调用方在卸载时执行。
  const disposeHint = label ? mountIconHint(button, label) : () => {}
  button.disposeHint = disposeHint
  return button
}
