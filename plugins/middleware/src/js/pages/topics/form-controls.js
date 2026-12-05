/**
 * form-controls.js — Topic 表单输入控件和开关状态，供视图模板组合使用。
 */
import { el } from '@mw/components.js'

/* —— 表单原子 —— */
export function switchRow(label, initial) {
  const sw = el('button', { class: `switch ${initial ? 'on' : ''}`, type: 'button', role: 'switch', 'aria-checked': String(!!initial), 'aria-label': label })
  const state = { value: !!initial }
  sw.addEventListener('click', () => {
    state.value = !state.value
    sw.classList.toggle('on', state.value)
    sw.setAttribute('aria-checked', String(state.value))
  })
  const row = el('div', { class: 'switch-row' }, [sw, el('span', { class: 'sl' }, label)])
  return { row, get: () => state.value }
}
export function textInput(attrs = {}) { return el('input', { type: 'text', autocomplete: 'off', ...attrs }) }
export function numInput(value, attrs = {}) { return el('input', { type: 'number', value: String(value), ...attrs }) }

