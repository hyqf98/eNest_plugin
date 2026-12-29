/** 预览面板：文本（编码探测）与图片；其余类型给出去系统打开的引导。 */
import { backend } from './backend.js'
import { fileKind } from './icons.js'
import { formatSize, formatWhen } from './query.js'

const TEXT_KINDS = new Set(['code', 'doc', 'sheet'])
const TEXT_EXT_EXTRA = 'log ini conf env gitignore npmrc editorconfig properties'

function textReadable(ext) {
  return TEXT_KINDS.has(fileKind({ ext, isDirectory: false })) || TEXT_EXT_EXTRA.includes(String(ext || ''))
}

export function createPreview(root) {
  let seq = 0

  const node = (tag, className, text) => {
    const element = document.createElement(tag)
    if (className) element.className = className
    if (text != null) element.textContent = text
    return element
  }

  function previewMessage(text) {
    const message = node('div', 'pk-empty-state')
    message.append(node('span', 'pk-empty-hint', text))
    return message
  }

  function previewLoading(text) {
    const message = node('div', 'pk-loading-state', text)
    message.setAttribute('role', 'status')
    return message
  }

  function placeholder(text) {
    seq++
    root.replaceChildren(previewMessage(text))
  }

  function renderHeader(file, metaText) {
    const head = node('div', 'preview-head')
    head.append(node('strong', 'preview-name', file.name), node('span', 'preview-meta', metaText))
    return head
  }

  async function load(file) {
    const token = ++seq
    const metaBits = [formatSize(file.size, file.isDirectory), formatWhen(file.mtimeMs)].filter(Boolean).join(' · ')
    if (file.isDirectory) {
      const head = renderHeader(file, metaBits)
      const body = previewMessage('双击或按 Enter 在文件管理器中打开目录')
      root.replaceChildren(head, body)
      return
    }
    const kind = fileKind(file)
    if (kind === 'image') {
      root.replaceChildren(renderHeader(file, metaBits), previewLoading('正在读取图片…'))
      try {
        const { dataUrl } = await backend.readImage(file.path)
        if (token !== seq) return
        const image = node('img', 'preview-image')
        image.src = dataUrl
        image.alt = file.name
        root.replaceChildren(renderHeader(file, metaBits), image)
      } catch (error) {
        if (token !== seq) return
        root.replaceChildren(renderHeader(file, metaBits), previewMessage(error.message))
      }
      return
    }
    if (textReadable(file.ext)) {
      root.replaceChildren(renderHeader(file, metaBits), previewLoading('正在读取内容…'))
      try {
        const { content, encoding, truncated, size } = await backend.readText(file.path)
        if (token !== seq) return
        const pre = node('pre', 'preview-text')
        pre.textContent = content
        const foot = node('div', 'preview-note', `${encoding}${truncated ? ` · 已截断（文件 ${formatSize(size)}）` : ''}`)
        root.replaceChildren(renderHeader(file, metaBits), pre, foot)
      } catch (error) {
        if (token !== seq) return
        root.replaceChildren(renderHeader(file, metaBits), previewMessage(error.message))
      }
      return
    }
    root.replaceChildren(renderHeader(file, metaBits), previewMessage('该文件类型不支持预览。按 Enter 使用系统应用打开。'))
  }

  placeholder('选择左侧文件查看预览')
  return { load, placeholder, destroy() { seq++; root.replaceChildren() } }
}
