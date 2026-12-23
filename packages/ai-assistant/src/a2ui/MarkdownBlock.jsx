/**
 * MarkdownBlock.jsx — AI 消息的 markdown 渲染块：白名单标签、安全链接、代码高亮与 SQL 代码块复制。
 */
import { createElement, Fragment, memo, useEffect, useMemo, useRef, useState } from 'react'
import { svgIcon } from '../panel/icons.mjs'
import { clipboardWrite } from '../assistant.mjs'
import { disposeChart } from './charts.mjs'
import { chartKindOfLegacy, mountChartHolder, unmountChartHolder } from './legacyFence.mjs'
import { markdown } from './markdownModel.mjs'

const sqlLanguages = new Set(['sql', 'mysql', 'mariadb', 'postgres', 'postgresql', 'sqlite', 'tsql', 'plsql'])
const tags = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'em', 'strong', 's', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'a'])

function httpUrl(raw) {
  if (!/^https?:\/\//i.test(raw || '') || /[\s\u0000-\u001f\u007f]/u.test(raw)) return null
  try {
    const url = new URL(raw)
    return !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}

function useCopy() {
  const [status, setStatus] = useState('')
  const timer = useRef(null)
  const generation = useRef(0)
  useEffect(() => () => {
    generation.current += 1
    clearTimeout(timer.current)
  }, [])
  async function copy(text) {
    const request = ++generation.current
    const result = await clipboardWrite(text)
    if (request !== generation.current) return
    clearTimeout(timer.current)
    setStatus(result === true ? '已复制' : '复制失败')
    timer.current = setTimeout(() => setStatus(''), 1600)
  }
  return [status, copy]
}

function MarkdownLink({ href, children }) {
  const [status, copy] = useCopy()
  return (
    <>
      <button type="button" className="dbai-md-link" aria-description="复制链接" title={`${status || '复制链接'}：${href}`} onClick={() => void copy(href)}>
        {children?.length ? children : href}<svg className="dbai-md-link-mark" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
          {status === '已复制' ? <path d="m3 8 3 3 7-7" /> : <><rect x="5" y="5" width="8" height="8" rx="1.5" /><path d="M10 5V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1h1" /></>}
        </svg>
      </button>
      <span className="dbai-copy-status" role="status">{status}</span>
    </>
  )
}

function LegacyChart({ language, code }) {
  const container = useRef(null)
  useEffect(() => {
    const holder = mountChartHolder(chartKindOfLegacy(language), code)
    container.current?.append(holder)
    return () => {
      unmountChartHolder(holder)
      disposeChart(holder)
      holder.remove()
    }
  }, [language, code])
  return <div className="dbai-md-chart" ref={container} />
}

export function CodeBlock({ language = '', code, onOpenInEditor, streaming = false, className = '' }) {
  const [status, copy] = useCopy()
  const openSql = onOpenInEditor && sqlLanguages.has(language)
  return (
    <div className={`dbai-codeblock ${className}`.trim()}>
      <div className="dbai-code-head">
        <span className="dbai-code-lang">{language || '文本'}</span>
        <div className="dbai-code-actions">
          <button type="button" className="dbai-iconbtn dbai-iconbtn-icon" disabled={streaming} onClick={() => void copy(code)} title="复制" aria-label="复制" dangerouslySetInnerHTML={{ __html: svgIcon('copy') }} />
          {openSql && <button type="button" className="dbai-iconbtn dbai-iconbtn-icon" disabled={streaming} onClick={() => onOpenInEditor(code)} title="在编辑器打开" aria-label="在编辑器打开" dangerouslySetInnerHTML={{ __html: svgIcon('edit') }} />}
        </div>
        <span className="dbai-copy-status" role="status">{status}</span>
      </div>
      <pre className="dbai-code-body" tabIndex={0} aria-label={`${language || '文本'}代码`}><code>{code.replace(/\n$/, '')}</code></pre>
    </div>
  )
}

function parseNodes(tokens) {
  const root = []
  const stack = [root]
  for (const [key, token] of tokens.entries()) {
    if (token.nesting < 0) {
      if (stack.length > 1) stack.pop()
      continue
    }
    const children = token.children ? parseNodes(token.children) : []
    stack.at(-1).push({ key, token, children })
    if (token.nesting > 0) stack.push(children)
  }
  return root
}

function renderNodes(nodes, options) {
  return nodes.map(({ key, token, children }) => {
    if (token.type === 'text' || token.type === 'text_special') return token.content
    if (token.type === 'softbreak') return '\n'
    if (token.type === 'hardbreak') return <br key={key} />
    if (token.type === 'hr') return <hr key={key} />
    if (token.type === 'code_inline') return <code key={key}>{token.content}</code>
    if (token.type === 'image') return token.content
    if (token.type === 'fence' || token.type === 'code_block') {
      const language = /^[\w+-]{1,28}/.exec(token.info?.trim())?.[0]?.toLowerCase() || ''
      if (options.charts && !options.streaming && chartKindOfLegacy(language)) return <LegacyChart key={key} language={language} code={token.content} />
      return <CodeBlock key={key} language={language} code={token.content} {...options} />
    }
    const content = renderNodes(children, options)
    const { tag } = token
    if (token.hidden || !tags.has(tag)) return <Fragment key={key}>{content}</Fragment>
    if (tag === 'a') {
      const href = httpUrl(token.attrGet('href'))
      return href ? <MarkdownLink key={key} href={href}>{content}</MarkdownLink> : <Fragment key={key}>{content}</Fragment>
    }
    if (tag === 'table') {
      return <div key={key} className="dbai-md-table" role="region" aria-label="表格" tabIndex={0}><table>{content}</table></div>
    }
    const props = { key }
    if (tag === 'ol' && token.attrGet('start')) props.start = Number(token.attrGet('start'))
    if (tag === 'th') props.scope = 'col'
    if (tag === 'th' || tag === 'td') {
      const align = /^(?:text-align:)(left|right|center)$/.exec(token.attrGet('style'))?.[1]
      if (align) props.className = `dbai-md-align-${align}`
    }
    return createElement(tag, props, content)
  })
}

export const MarkdownBlock = memo(function MarkdownBlock({ source, onOpenInEditor, streaming = false, charts = false }) {
  const content = useMemo(() => {
    try { return renderNodes(parseNodes(markdown.parse(String(source ?? ''), {})), { onOpenInEditor, streaming, charts }) }
    catch { return <p className="dbai-md-fallback">{String(source ?? '')}</p> }
  }, [source, onOpenInEditor, streaming, charts])
  return (
    <div className="dbai-md dbai-rich-message">
      {content}
      {streaming && <span className="dbai-cursor" aria-hidden="true" />}
    </div>
  )
})

