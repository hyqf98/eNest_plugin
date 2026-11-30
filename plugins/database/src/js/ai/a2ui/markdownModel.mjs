import MarkdownIt from 'markdown-it'

export const markdown = MarkdownIt({ html: false, linkify: true })

const basicMarkdown = MarkdownIt({ html: false, linkify: false })
basicMarkdown.renderer.rules.link_open = () => ''
basicMarkdown.renderer.rules.link_close = () => ''
basicMarkdown.renderer.rules.image = (tokens, index) => basicMarkdown.utils.escapeHtml(tokens[index].content)

export function renderBasicMarkdown(source) {
  return Promise.resolve(basicMarkdown.render(String(source ?? '')))
}
