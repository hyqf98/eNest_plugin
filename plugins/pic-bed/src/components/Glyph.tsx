import { createElement } from 'react'
import type { Icon } from '@phosphor-icons/react'

/** 统一的图标包装：跟随文字颜色，尺寸固定，不参与无障碍朗读（旁边已有文字或 aria-label） */
export function Glyph({ icon, size = 16 }: { icon: Icon; size?: number }) {
  return createElement(icon, { size, weight: 'regular', 'aria-hidden': true })
}
