/**
 * InteractionCards.jsx — A2UI 交互卡片组件：向用户追问（AskUser）与 SQL 写操作确认（SqlConfirm），确认结果回传 agent。
 */
import { createContext, useContext, useEffect, useId, useRef, useState } from 'react'
import { createComponentImplementation, useA2uiSurface } from '@a2ui/react'
import { z } from 'zod'
import { CodeBlock, MarkdownBlock } from './MarkdownBlock.jsx'

export const InteractionContext = createContext(null)

export const AskUserImpl = createComponentImplementation({
  name: 'AskUser',
  description: 'Ask one necessary clarification before taking an ambiguous action. Finish your turn without calling any tool until the user has replied. Use short options only when they help; omit options for a free-text answer. Never request secrets or use this component to authorize a database write.',
  schema: z.object({
    question: z.string().min(1).max(240),
    detail: z.string().max(1200).optional(),
    options: z.array(z.object({
      value: z.string().min(1).max(100),
      label: z.string().min(1).max(140),
      detail: z.string().max(300).optional(),
      recommended: z.boolean().optional()
    })).max(8).optional(),
    multiple: z.boolean().optional(),
    allowCustom: z.boolean().optional()
  })
}, function AskUser({ props, context }) {
  const interaction = useContext(InteractionContext)
  const surface = useA2uiSurface()
  const componentId = context.componentModel.id
  const id = useId()
  const [selected, setSelected] = useState([])
  const [answer, setAnswer] = useState('')
  const [localStatus, setLocalStatus] = useState('')
  const [error, setError] = useState('')
  const status = localStatus || interaction?.questionStatus(surface?.id, componentId)
  const options = [...new Map((props.options || []).map((option) => [option.value, option])).values()]
  const choice = selected.filter((value) => options.some((option) => option.value === value))
  const hasTextField = !options.length || props.allowCustom !== false
  const freeText = hasTextField ? answer.trim() : ''
  const previewOnly = interaction?.previewOnly === true
  const disabled = !interaction || !!status || interaction.busy || previewOnly

  function send(skipped) {
    if (disabled || (!skipped && !choice.length && !freeText)) return
    const accepted = interaction.submitQuestion(surface?.id, componentId, {
      question: props.question,
      options: skipped ? [] : options.filter(({ value }) => choice.includes(value)).map(({ label, value }) => ({ label, value })),
      text: skipped ? '' : freeText,
      skipped
    })
    if (accepted) {
      setLocalStatus(skipped ? 'skipped' : 'answered')
      setError('')
    } else {
      setError('未能提交回复，请稍后重试。')
    }
  }

  return (
    <form className="dbai-question" aria-labelledby={`${id}-question`} onSubmit={(event) => { event.preventDefault(); send(false) }}>
      <header className="dbai-question-head">
        <span className="dbai-card-eyebrow">需要你的补充</span>
        <p id={`${id}-question`}>{props.question}</p>
      </header>
      {props.detail && <div className="dbai-question-detail"><MarkdownBlock source={props.detail} /></div>}
      {!status && <fieldset className="dbai-question-fields" disabled={disabled}>
        <legend className="dbai-copy-status">{options.length ? '选择答案' : '填写答案'}</legend>
        {options.map((option) => (
          <label key={option.value} className="dbai-question-option">
            <input
              type={props.multiple ? 'checkbox' : 'radio'} name={`${id}-choice`} value={option.value}
              checked={choice.includes(option.value)}
              onChange={(event) => {
                const checked = event.target.checked
                setSelected((current) => props.multiple
                  ? checked ? [...current, option.value] : current.filter((value) => value !== option.value)
                  : [option.value])
                if (!props.multiple) setAnswer('')
              }}
            />
            <span className="dbai-question-option-copy">
              <span>{option.label}{option.recommended && <span className="dbai-question-recommended">推荐</span>}</span>
              {option.detail && <small>{option.detail}</small>}
            </span>
          </label>
        ))}
        {hasTextField && <label className="dbai-question-text">
          <span>{options.length ? '其他答案' : '你的回复'}</span>
          <textarea rows={2} maxLength={2000} value={answer} onChange={(event) => {
            setAnswer(event.target.value)
            if (!props.multiple && event.target.value.trim()) setSelected([])
          }} />
        </label>}
      </fieldset>}
      {status ? <div className="dbai-question-status" role="status">{status === 'skipped' ? '已跳过' : '已提交回复'}</div> : previewOnly ? (
        <div className="dbai-question-status dbai-question-preview" role="status">请在助手会话中回复</div>
      ) : (
        <footer className="dbai-question-actions">
          {error ? <span className="dbai-question-error" role="alert">{error}</span> : null}
          {interaction?.busy ? <span className="dbai-question-wait" role="status">等待当前轮结束</span> : null}
          <button type="button" className="dbai-btn ghost" disabled={disabled} onClick={() => send(true)}>跳过</button>
          <button type="submit" className="dbai-btn primary" disabled={disabled || (!choice.length && !freeText)}>提交回复</button>
        </footer>
      )}
    </form>
  )
})

const approvalLabels = { done: '已允许执行', cancelled: '已拒绝执行', stopped: '已停止', expired: '确认已失效' }

export const SqlConfirmImpl = createComponentImplementation({
  name: 'SqlConfirm',
  schema: z.object({
    tool: z.string(),
    title: z.string().optional(),
    target: z.string().optional(),
    summary: z.string(),
    sql: z.string().optional(),
    settled: z.string().optional()
  })
}, function SqlConfirm({ props }) {
  const interaction = useContext(InteractionContext)
  const surface = useA2uiSurface()
  const id = useId()
  const cancelRef = useRef(null)
  const previewOnly = interaction?.previewOnly === true
  const approval = previewOnly ? undefined : interaction?.getApproval(surface?.id)
  const pending = previewOnly
    ? !!interaction?.hasPendingApproval?.(surface?.id)
    : !!approval
  const settled = props.settled || (pending ? '' : 'expired')
  const state = settled
    ? approvalLabels[settled] || approvalLabels.expired
    : previewOnly ? '等待在助手会话中确认' : '写操作确认'
  useEffect(() => {
    if (!settled && !previewOnly) cancelRef.current?.focus({ preventScroll: true })
  }, [settled, previewOnly, surface?.id])
  return (
    <section className={`dbai-confirm ${settled ? (settled === 'done' ? 'done' : 'cancelled') : ''}`} aria-labelledby={`${id}-title`}>
      <header className="dbai-confirm-head">
        <span className="dbai-confirm-badge" role="status">{state}</span>
        <code className="dbai-confirm-tool" title={props.tool}>{props.tool}</code>
      </header>
      <div className="dbai-confirm-body">
        <p id={`${id}-title`} className="dbai-confirm-summary">{props.title || (props.sql ? '执行 SQL 写入' : props.summary)}</p>
        {props.target && <p className="dbai-confirm-target">目标：{props.target}</p>}
        {!settled && (
          <p className="dbai-confirm-target">
            {previewOnly ? '写操作需要在助手会话中核对并确认。' : '确认后仅执行本次请求，请先核对操作内容。'}
          </p>
        )}
        {!props.sql && props.title && props.summary && <p className="dbai-confirm-target">{props.summary}</p>}
        {props.sql && <CodeBlock language="sql" code={props.sql} onOpenInEditor={approval?.openInEditor} className="dbai-confirm-source" />}
      </div>
      {!settled && !previewOnly && <footer className="dbai-confirm-actions">
        <button ref={cancelRef} type="button" className="dbai-btn" onClick={approval?.reject}>取消</button>
        <button type="button" className="dbai-btn primary" onClick={approval?.approve}>确认执行</button>
      </footer>}
    </section>
  )
})
