/**
 * markdown.js —— Markdown 渲染。原文和译文走同一个渲染器、同一套样式，这是左右对照时格式一致的保证。
 * 用 markdown-it 渲染、dompurify 消毒。技能内容来自网上，当不可信输入处理。
 */
import MarkdownIt from 'markdown-it'
import DOMPurify from 'dompurify'

const md = new MarkdownIt({ html: false, linkify: false, typographer: false, breaks: false })

/** 开头的元信息块：首行是 ---，到下一个单独成行的 --- 为止，中间不能有空行。没有就返回 null。 */
export function splitFrontmatter(text) {
  const m = /^---[^\S\r\n]*\r?\n((?:(?!\r?\n[\t ]*\r?\n)[\s\S])*?)\r?\n---[^\S\r\n]*(?:\r?\n|$)/.exec(String(text ?? ''))
  if (!m) return null
  return { body: m[1], rest: String(text ?? '').slice(m[0].length) }
}

const escapeHtml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** 渲染成消毒过的 HTML 字符串。开头的元信息块单独画成等宽块，不走 markdown。 */
export function renderMarkdown(text) {
  const src = String(text ?? '')
  const fm = splitFrontmatter(src)
  const html = md.render(fm ? fm.rest : src)
  const head = fm ? `<pre class="sm-frontmatter"><code>${escapeHtml(fm.body)}</code></pre>\n` : ''
  if (typeof DOMPurify.sanitize === 'function') return DOMPurify.sanitize(head + html, { FORBID_TAGS: ['style', 'iframe', 'form', 'input', 'button', 'textarea', 'select'], FORBID_ATTR: ['style', 'onerror', 'onclick', 'onload'] })
  return head + html
}

/** 按扩展名判断文件类型，和后端 fileKind 的规则保持一致。 */
export function fileKind(name) {
  const ext = (name.split('.').pop() ?? '').toLowerCase()
  if (ext === 'md' || ext === 'mdx' || ext === 'markdown') return 'markdown'
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico'].includes(ext)) return 'image'
  if (['pyc', 'exe', 'bin', 'dylib', 'so', 'dll', 'zip', 'tar', 'gz', 'tgz', '7z', 'rar', 'wasm', 'pdf'].includes(ext)) return 'binary'
  if (['sh', 'bash', 'zsh', 'py', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'rb', 'go', 'rs', 'java', 'json', 'yaml', 'yml', 'toml', 'xml', 'css', 'html', 'sql'].includes(ext)) return 'code'
  return 'text'
}

/** 极简的语法着色：只分关键字、字符串、注释三类，够看出结构。 */
export function highlightCode(text, lang) {
  const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  const isShell = ['sh', 'bash', 'zsh'].includes(lang)
  const isPython = ['py'].includes(lang)
  return text.split('\n').map(line => {
    const e = esc(line)
    const t = line.trimStart()
    if (!t) return ''
    if (t.startsWith('#') && !t.startsWith('#!') && (isShell || isPython)) return `<span class="sm-tok-c">${e}</span>`
    if (t.startsWith('//') || t.startsWith('--')) return `<span class="sm-tok-c">${e}</span>`
    if (/^(".*"|'.*'|`.*`)$/.test(t)) return `<span class="sm-tok-s">${e}</span>`
    const kw = /^(export|import|from|const|let|var|function|return|if|else|for|while|def|class|async|await|try|catch|throw|new|public|private|interface|type)\b/.exec(t)
    if (kw) return e.replace(kw[1], `<span class="sm-tok-k">${kw[1]}</span>`)
    const kv = /^([\w.-]+)(\s*:\s*)(.*)$/.exec(t)
    if (kv && ['json', 'yaml', 'yml', 'toml'].includes(lang)) return `${kv[1]}${kv[2]}<span class="sm-tok-s">${kv[3]}</span>`
    return e
  }).join('\n')
}

/** 把文件大小格式化成人能读的。 */
export function fmtSize(n) {
  if (!Number.isFinite(n)) return ''
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  if (n >= 1024) return `${Math.round(n / 1024)} KB`
  return `${n} B`
}

export function fmtCount(n) {
  if (!Number.isFinite(n)) return ''
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')} 万`
  return String(n)
}
