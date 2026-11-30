import { escapeHtml } from '@enest/plugin-kit/workbench'

export function helpDisclosure(label, text) {
  return `<details class="wb-help"><summary>${escapeHtml(label)}</summary><p>${escapeHtml(text)}</p></details>`
}
