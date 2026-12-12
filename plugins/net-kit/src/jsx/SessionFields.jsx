/** 会话保留输入值，编辑时只刷新当前控件，避免连带重绘长响应和消息列表。 */
import { useReducer } from 'react'
import { ASSERT_TYPES } from '../js/core.js'

const useRefresh = () => useReducer(revision => revision + 1, 0)[1]

export function SessionInput({ model, field, fallback, ...props }) {
  const refresh = useRefresh()
  function change(event) {
    const input = event.currentTarget
    model[field] = input.type === 'number' && input.value ? input.valueAsNumber : input.value
    refresh()
  }
  function blur() {
    if (fallback !== undefined && !model[field]) {
      model[field] = fallback
      refresh()
    }
  }
  return <input className="nk-input nk-mono" data-input-context="editor" {...props}
    value={model[field] ?? ''} onChange={change} onBlur={blur} />
}

export function PairEditor({ pairs, label }) {
  const refresh = useRefresh()
  return (
    <div className="nk-pairs">
      {!pairs.length && <div className="nk-empty">暂无{label}，点击下方添加</div>}
      {pairs.map((pair, index) => (
        <div className="nk-kv" key={index}>
          <input type="checkbox" checked={pair.enabled !== false} aria-label={`启用${label} ${index + 1}`}
            onChange={event => { pair.enabled = event.target.checked; refresh() }} />
          <SessionInput model={pair} field="key" placeholder="Key" aria-label={`${label}名称 ${index + 1}`} />
          <SessionInput model={pair} field="value" placeholder="Value（支持 {{var}}）" aria-label={`${label}值 ${index + 1}`} />
          <button className="del" type="button" title="删除" aria-label={`删除${label} ${index + 1}`}
            onClick={() => { pairs.splice(index, 1); refresh() }}>✕</button>
        </div>
      ))}
      <button className="pk-btn pk-btn-ghost pk-btn-sm nk-kv-add" type="button"
        onClick={() => { pairs.push({ key: '', value: '', enabled: true }); refresh() }}>+ 添加</button>
    </div>
  )
}

export function AssertionEditor({ assertions }) {
  const refresh = useRefresh()
  function change(rule, key, value) {
    rule[key] = value
    rule.result = null
    refresh()
  }
  return (
    <div className="nk-asserts">
      {assertions.map((rule, index) => {
        const path = rule.type === 'jsonPathExists' || rule.type === 'jsonPathNotExists'
        const field = path ? 'target' : 'expected'
        return (
          <div className="nk-assert" key={index}>
            <select className="nk-select" value={rule.type} aria-label="断言类型"
              onChange={event => change(rule, 'type', event.target.value)}>
              {Object.entries(ASSERT_TYPES).map(([type, meta]) => <option key={type} value={type}>{meta.label}</option>)}
            </select>
            <input className="nk-input nk-mono" placeholder={path ? 'JSONPath（如 $.data.list[0].id）' : '期望值'}
              data-input-context="editor" aria-label={path ? 'JSONPath' : '期望值'} value={rule[field] ?? ''}
              onChange={event => change(rule, field, event.target.value)} />
            <span className={'res ' + (rule.result ? (rule.result.pass ? 'pass' : 'fail') : 'idle')}
              title={rule.result ? `实际：${rule.result.actual}` : '发送后自动执行'}>
              {rule.result ? (rule.result.pass ? '通过' : '未通过') : '—'}
            </span>
            <button className="del" type="button" title="删除" aria-label={`删除断言 ${index + 1}`}
              onClick={() => { assertions.splice(index, 1); refresh() }}>✕</button>
          </div>
        )
      })}
      <button className="pk-btn pk-btn-ghost pk-btn-sm" type="button"
        onClick={() => { assertions.push({ type: 'statusEq', target: '', expected: '200' }); refresh() }}>+ 添加断言</button>
    </div>
  )
}
