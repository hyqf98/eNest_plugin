/**
 * PromptDialog.jsx — 单行文本输入对话框（命令式侧调用的 React 渲染层）。
 * window.prompt 在 Electron 渲染进程里恒返回 null，重命名这类输入一律走这里。
 * 本插件只引入了 pk-ui.css、没有 Radix 依赖，所以复用 .pk-dialog-* / .pk-prompt-* 类名自己画遮罩与弹层。
 * 用法：const name = await askText({ title, defaultValue })，取消时得到 null。
 */
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

function PromptForm({ title, defaultValue, onCancel, onSubmit }) {
  const [value, setValue] = useState(defaultValue)
  const inputRef = useRef(null)
  useEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.focus()
    input.select()
  }, [])
  return (
    <div
      className="pk-dialog-overlay"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel() }}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onCancel() } }}
    >
      <div className="pk-dialog-content" role="dialog" aria-modal="true" aria-label={title}>
        <div className="pk-dialog-title">{title}</div>
        <form
          className="pk-prompt-form"
          onSubmit={(event) => { event.preventDefault(); onSubmit(value.trim()) }}
        >
          <input
            ref={inputRef}
            className="pk-input"
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
          <div className="pk-prompt-actions">
            <button type="button" className="pk-btn pk-btn-ghost" onClick={onCancel}>取消</button>
            <button type="submit" className="pk-btn pk-btn-primary">确定</button>
          </div>
        </form>
      </div>
    </div>
  )
}

/** 弹出输入框并等待结果；同一时刻只允许一个，重复调用直接返回 null。 */
export function askText({ title, defaultValue = '' }) {
  if (document.querySelector('[data-dbai-prompt], [data-dbai-choice]')) return Promise.resolve(null)
  const host = document.createElement('div')
  host.dataset.dbaiPrompt = ''
  document.body.append(host)
  const root = createRoot(host)
  return new Promise((resolve) => {
    const finish = (value) => {
      root.unmount()
      host.remove()
      resolve(value)
    }
    root.render(
      <PromptForm
        title={title}
        defaultValue={defaultValue}
        onCancel={() => finish(null)}
        onSubmit={finish}
      />
    )
  })
}

function ChoiceDialog({ title, message, options, cancelLabel, onCancel, onChoose }) {
  const cancelRef = useRef(null)
  const dialogRef = useRef(null)
  useEffect(() => {
    cancelRef.current?.focus()
  }, [])
  function onKeyDown(event) {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onCancel()
      return
    }
    if (event.key !== 'Tab') return
    const focusable = [...dialogRef.current.querySelectorAll('button:not(:disabled)')]
    if (!focusable.length) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }
  return (
    <div
      className="pk-dialog-overlay"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel() }}
    >
      <div
        ref={dialogRef}
        className="pk-dialog-content dbai-choice-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="dbai-choice-title"
        aria-describedby="dbai-choice-message"
        onKeyDown={onKeyDown}
      >
        <div id="dbai-choice-title" className="pk-dialog-title">{title}</div>
        <p id="dbai-choice-message" className="dbai-choice-message">{message}</p>
        <div className="dbai-choice-options">
          {options.map((option) => (
            <button
              key={option.id}
              type="button"
              className={`dbai-choice-option${option.tone ? ` ${option.tone}` : ''}`}
              onClick={() => onChoose(option.id)}
            >
              <strong>{option.label}</strong>
              {option.description ? <span>{option.description}</span> : null}
            </button>
          ))}
        </div>
        <div className="pk-prompt-actions">
          <button ref={cancelRef} type="button" className="pk-btn pk-btn-ghost" onClick={onCancel}>
            {cancelLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

/** 连接切换等需要明确选择的二选一确认；默认焦点在取消，Escape 取消并恢复原焦点。 */
export function askChoice({ title, message = '', options = [], cancelLabel = '取消' }) {
  if (!Array.isArray(options) || !options.length) return Promise.resolve(null)
  if (document.querySelector('[data-dbai-choice], [data-dbai-prompt]')) return Promise.resolve(null)
  const restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const host = document.createElement('div')
  host.dataset.dbaiChoice = ''
  document.body.append(host)
  const root = createRoot(host)
  return new Promise((resolve) => {
    const finish = (value) => {
      root.unmount()
      host.remove()
      if (restoreFocus?.isConnected) restoreFocus.focus({ preventScroll: true })
      resolve(value)
    }
    root.render(
      <ChoiceDialog
        title={title}
        message={message}
        options={options}
        cancelLabel={cancelLabel}
        onCancel={() => finish(null)}
        onChoose={finish}
      />
    )
  })
}
