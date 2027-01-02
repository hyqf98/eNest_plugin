/**
 * PanelBody.jsx — AI 面板消息区（React 渲染层，替换旧 render.mjs/markdownLite.mjs）
 */

/*
 * 结构：imperative 壳（panel.mjs）持有 host（a2ui/session.mjs），把 body 交给这里的
 * PanelBody 渲染。消息模型（sessions.mjs 持久化）：
 *   user{content} / assistant{content, surfaces?} / assistant-turn{toolCalls[], content, surfaces?}
 * assistant 消息的 surfaces = 该轮 A2UI 线报产出的 surfaceId 列表（回放用 host.ledger 重放）。
 * 流式：agent 循环把当前轮的 live 状态（文本增量/当前 surfaces）推给 PanelBody。
 * MarkdownBlock 同时用于实时回答和历史回放，保留旧图表围栏支持。
 */

import { useEffect, useId, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { MarkdownBlock } from './MarkdownBlock.jsx'
import {
  A2uiSurfaceList,
  createA2uiInteraction,
  questionStatusesFromMessages
} from './A2uiSurfaceView.jsx'
import { summarizeArgs } from '../confirm.mjs'
import { getOptions } from '../assistant.mjs'
import { contextDetailRows, contextKindLabel, contextSummary } from '../context.mjs'
import '../../styles/content.css'

/* ── 工具轮次块 ── */

function fmtDuration(ms) {
  if (ms == null) return ''
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`
}

function ToolRow({ entry, active }) {
  const [open, setOpen] = useState(false)
  const summary = summarize(entry)
  return (
    <div className={`dbai-tool-row status-${entry.status || 'running'}`}>
      <button type="button" className="dbai-tool-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className={active ? 'enest-runner' : `dbai-tool-dot ${entry.status || 'running'}`} aria-hidden="true" />
        <code className="dbai-tool-name">{entry.tool}</code>
        <span className="dbai-tool-summary">{summary}</span>
        <span className="dbai-tool-ms">{fmtDuration(entry.ms)}</span>
      </button>
      {open ? (
        <div className="dbai-tool-detail">
          <pre className="dbai-tool-args">{safeJson(entry.args)}</pre>
          {entry.text ? <div className="dbai-tool-result">
            {entry.status === 'error' ? pluginErrorMessage(entry.text, '工具执行失败，请检查输入后重试。') : entry.text}
          </div> : null}
          <MiniTable structured={entry.structured} />
        </div>
      ) : null}
    </div>
  )
}

function summarize(entry) {
  try {
    return summarizeArgs(entry.tool, entry.args) || ''
  } catch { return '' }
}

function safeJson(value) {
  try { return JSON.stringify(value, null, 2) ?? 'null' } catch { return String(value) }
}

function MiniTable({ structured }) {
  const table = useMemo(() => {
    const results = structured?.results
    const first = Array.isArray(results) ? results.find((r) => Array.isArray(r?.rows) && r.rows.length) : null
    const plan = structured?.result
    const source = first || plan
    if (!source || !Array.isArray(source.columns) || !source.columns.length) return null
    return {
      columns: source.columns.slice(0, 6).map((col) => (typeof col === 'object' ? (col?.name ?? '') : String(col ?? ''))),
      rows: source.rows.slice(0, 8).map((row) => (Array.isArray(row) ? row : [row]).slice(0, 6).map((cell) => {
        if (cell === null || cell === undefined) return 'NULL'
        if (typeof cell === 'object') { try { return JSON.stringify(cell) } catch { return String(cell) } }
        return String(cell)
      })),
      total: source.rowCount ?? source.rows.length,
      truncated: !!source.truncated
    }
  }, [structured])
  if (!table) return null
  return (
    <div className="dbai-mini-wrap">
      <table className="dbai-mini-table">
        <thead><tr>{table.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
        <tbody>
          {table.rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j} title={cell}>{cell.length > 60 ? `${cell.slice(0, 60)}…` : cell}</td>)}</tr>)}
        </tbody>
      </table>
      <div className="dbai-mini-foot">
        {table.total > table.rows.length ? `共 ${table.total} 行，已显示前 ${table.rows.length} 行${table.truncated ? '（已截断）' : ''}` : `共 ${table.total} 行`}
      </div>
    </div>
  )
}

function TurnBlock({ message, liveEntry }) {
  const [open, setOpen] = useState(true)
  const calls = message.toolCalls || []
  // 工具按顺序执行，未轮到的工具也标记为 running。只在当前工具或收起后的标题显示小人。
  const activeIndex = liveEntry ? calls.findIndex((call) => call.status === 'running') : -1
  const running = activeIndex >= 0
  const errors = calls.filter((c) => c.status === 'error').length
  const finished = message.ms != null
  const label = finished || !running
    ? `执行了 ${calls.length} 个工具${message.ms != null ? ` · 耗时 ${fmtDuration(message.ms)}` : ''}${errors ? ` · ${errors} 个失败` : ''}`
    : `执行中…（${calls.filter((c) => c.status !== 'running').length}/${calls.length}）`
  useEffect(() => { if (finished) setOpen(false) }, [finished])
  return (
    <div className={`dbai-turn${open ? ' open' : ''}${running ? ' running' : ''}`}>
      <button type="button" className="dbai-turn-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {running && !open ? <span className="enest-runner" aria-hidden="true" /> : null}
        <span className="dbai-turn-label">{label}</span>
        <span className="dbai-turn-chevron">⌄</span>
      </button>
      <div className="dbai-turn-tree" hidden={!open}>
        {calls.map((call, i) => <ToolRow key={i} entry={call} active={i === activeIndex} />)}
      </div>
    </div>
  )
}

/* ── 思考行（对齐 DSH ReasoningRow）── */

/**
 * 思维链折叠行：默认收起只显示「已思考 Ns」/「思考中…」，
 * 展开后按 markdown 渲染 reasoning 正文。与回答正文分离，不混进气泡。
 */
function ReasoningRow({ text, streaming }) {
  const [open, setOpen] = useState(false)
  const seconds = useMemo(() => {
    // 粗略估算：中文约 3 字/秒；仅作标题上的量感提示，不追求精确。
    const n = Math.round((text?.length || 0) / 3)
    return n > 0 ? n : 0
  }, [text])
  if (!text) return null
  const label = streaming ? '思考中…' : seconds ? `已思考 ${seconds}s` : '已思考'
  return (
    <div className={`dbai-reason${open ? ' open' : ''}`}>
      <button type="button" className="dbai-reason-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className={streaming ? 'enest-runner' : 'dbai-reason-dot'} aria-hidden="true" />
        <span className="dbai-reason-label">{label}</span>
        <span className="dbai-reason-chevron" aria-hidden="true">›</span>
      </button>
      {open ? <div className="dbai-reason-body"><MarkdownBlock source={text} streaming={streaming} /></div> : null}
    </div>
  )
}

/* ── 空态引导 ── */

// 空态说明与建议问题：插件可经 createAiAssistant({ copy }) 覆盖；没给就是数据库的默认文案。
// 建议问题分「有连接 / 没连接」两组，有连接那组可以拿到当前连接对象拼出更具体的句子
const DEFAULT_SUGGESTIONS = {
  unbound: ['列出所有连接', '查看当前库的表'],
  bound: (connection) => [`这个库有哪些表？`, `统计 ${connection.driver} 里最大的 5 张表`, '画一张 ER 图看看核心表关系'],
}

function EmptyState({ connection, onSuggest }) {
  const copy = getOptions().copy || {}
  const suggestions = useMemo(() => {
    if (!connection) return copy.suggestions?.unbound || DEFAULT_SUGGESTIONS.unbound
    const bound = copy.suggestions?.bound
    return (typeof bound === 'function' ? bound(connection) : bound) || DEFAULT_SUGGESTIONS.bound(connection)
  }, [connection, copy])
  return (
    <div className="dbai-empty pk-empty-state">
      <p>{copy.emptyHint || '连接数据库后直接提问，我会调用数据库工具作答。'}</p>
      <div className="dbai-suggest">
        {suggestions.map((text) => (
          <button key={text} type="button" className="dbai-suggest-chip" onClick={() => onSuggest?.(text)}>{text}</button>
        ))}
      </div>
    </div>
  )
}

function ContextBadge({ contexts, resolveConnection }) {
  const [openId, setOpenId] = useState(null)
  const baseId = useId()
  if (!contexts.length) return null
  return (
    <div className="dbai-context-badges">
      {contexts.map((context, index) => {
        const id = `${baseId}-${index}`
        const label = contextKindLabel(context)
        const summary = contextSummary(context)
        const open = openId === index
        const connection = resolveConnection?.(context.connectionId) || null
        return (
          <div key={id} className={`dbai-context-badge${open ? ' open' : ''}`}>
            <button
              type="button"
              className="dbai-conn-chip dbai-context-badge-toggle"
              aria-expanded={open}
              aria-controls={`${id}-detail`}
              title="展开查看实际发送的来源、字段、行数与截断说明"
              onClick={() => setOpenId(open ? null : index)}
            >
              <span className="dbai-conn-label">{label} · {summary}</span>
              <span className="dbai-context-chevron" aria-hidden="true">⌄</span>
            </button>
            {open ? (
              <dl id={`${id}-detail`} className="dbai-context-detail-list">
                {contextDetailRows(context, { connection }).map((row, rowIndex) => (
                  <div key={rowIndex} className="dbai-context-detail-row">
                    <dt>{row.label}</dt>
                    <dd>{row.value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

/* ── 主组件 ── */

/**
 * live：agent 循环推送的当前轮实时状态（panel 命令式侧 setLive 更新）：
 *   { phase: 'streaming'|'idle', text, turnEntries?: toolCall[], surfaces?: string[] }
 */
export function PanelBody({ host, session, live, connection, resolveConnection, onSuggest, onOpenInEditor, messagesRevision }) {
  const messages = session?.messages || []
  const questionStatuses = useMemo(
    () => questionStatusesFromMessages(session?.messages),
    [session, messagesRevision]
  )
  const busy = live?.busy ?? (live?.phase === 'streaming' || !!live?.turnEntries?.length)
  // 面板复制了实时数组，条目仍与消息中的对象相同。已写入会话的工具轮次只绘制一次。
  const liveCalls = busy && live?.turnEntries?.length ? live.turnEntries : null
  const currentTurn = liveCalls && messages.at(-1)?.toolCalls?.[0] === liveCalls[0] ? messages.at(-1) : null
  const interaction = useMemo(
    () => createA2uiInteraction({ host, busy, questionStatuses }),
    [host, busy, questionStatuses]
  )

  return (
    <div className="dbai-body-inner" key={session?.id}>
      {!messages.length && !live?.text ? <EmptyState connection={connection} onSuggest={onSuggest} /> : null}
      {messages.map((message, i) => {
        if (message.role === 'user') {
          const contexts = Array.isArray(message.contexts) && message.contexts.length
            ? message.contexts
            : message.context ? [message.context] : []
          return (
            <div key={i} className="dbai-msg user">
              <ContextBadge contexts={contexts} resolveConnection={resolveConnection} />
              <div className="dbai-bubble">{message.content}</div>
            </div>
          )
        }
        if (message.role === 'assistant') {
          return (
            <div key={i} className="dbai-msg assistant">
              {message.reasoning ? <ReasoningRow text={message.reasoning} /> : null}
              {message.content ? <MarkdownBlock source={message.content} onOpenInEditor={onOpenInEditor} charts /> : null}
              {message.surfaces?.length ? (
                <A2uiSurfaceList host={host} ids={message.surfaces} interaction={interaction} />
              ) : null}
            </div>
          )
        }
        if (message.role === 'assistant-turn') {
          return (
            <div key={i}>
              <TurnBlock message={message} liveEntry={message === currentTurn} />
              {message.surfaces?.length ? (
                <A2uiSurfaceList host={host} ids={message.surfaces} interaction={interaction} />
              ) : null}
              {message.content ? (
                <div className="dbai-msg assistant">
                  <MarkdownBlock source={message.content} onOpenInEditor={onOpenInEditor} charts />
                </div>
              ) : null}
            </div>
          )
        }
        return null
      })}
      {busy && (live?.phase === 'streaming' || liveCalls) ? (
        <div>
          {liveCalls && !currentTurn ? <TurnBlock message={{ toolCalls: liveCalls, ms: null }} liveEntry /> : null}
          {!liveCalls && !live.text && !live.reasoning && !live.surfaces?.length ? (
            <span className="pk-loading-state is-compact" role="status">等待回复…</span>
          ) : null}
          {live.reasoning ? <ReasoningRow text={live.reasoning} streaming={live.phase === 'streaming' && !live.text} /> : null}
          {live.phase === 'streaming' && live.text ? (
            <div className="dbai-msg assistant streaming">
              <MarkdownBlock source={live.text} onOpenInEditor={onOpenInEditor} streaming />
            </div>
          ) : null}
          {live.surfaces?.length ? (
            <A2uiSurfaceList host={host} ids={live.surfaces} interaction={interaction} />
          ) : null}
        </div>
      ) : null}
      {live?.notice ? <div className="dbai-msg assistant"><div className="dbai-error-notice">{live.notice}</div></div> : null}
    </div>
  )
}

/* ── 挂载入口（panel.mjs 命令式侧调用）── */

export function mountPanelBody(container, getProps) {
  const root = createRoot(container)
  let props = getProps()
  const render = () => root.render(<PanelBody {...props} />)
  render()
  return {
    update(next) { props = { ...props, ...next }; render() },
    unmount() { root.unmount() }
  }
}
