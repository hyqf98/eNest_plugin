/**
 * helpDisclosure.js — 折叠式帮助说明块（<details>）的 HTML 生成。
 */
import { escapeHtml } from '@enest/plugin-kit/workbench'

export function helpDisclosure(label, text) {
  return `<details class="wb-help"><summary>${escapeHtml(label)}</summary><p>${escapeHtml(text)}</p></details>`
}
