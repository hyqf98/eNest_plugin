/**
 * color-picker.js — color-picker 的纯 HTML 模板，不访问 DOM 或应用状态
 */
import { COLOR_SWATCHES } from '../services/color.js'

export function colorSwatchesHtml(cur) {
  return (
    COLOR_SWATCHES.map((c) => {
        const active = c === cur ? ' active' : ''
        return (
          '<button type="button" class="swatch' +
          active +
          '" data-color="' +
          c +
          '" style="background:' +
          c +
          '" title="' +
          c +
          '" aria-label="' +
          c +
          '"></button>'
        )
      }).join('')
  )
}
