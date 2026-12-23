/**
 * markdownModel.mjs — markdown-it 实例：完整版（表格/链接）与基础版（纯文本链接，用于 A2UI 文本节点）。
 */
import MarkdownIt from 'markdown-it'

export const markdown = MarkdownIt({ html: false, linkify: true })

const basicMarkdown = MarkdownIt({ html: false, linkify: false })
basicMarkdown.renderer.rules.link_open = () => ''
basicMarkdown.renderer.rules.link_close = () => ''
basicMarkdown.renderer.rules.image = (tokens, index) => basicMarkdown.utils.escapeHtml(tokens[index].content)

export function renderBasicMarkdown(source) {
  return Promise.resolve(basicMarkdown.render(String(source ?? '')))
}
