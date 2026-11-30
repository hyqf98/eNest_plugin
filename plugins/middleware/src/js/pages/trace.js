/** RocketMQ 消息轨迹：按 Key / MsgId 查询链路，produced → stored → consume-attempt*n 时间线 */
import { el, emptyState, fmt, gate, escapeHtml, helpDisclosure } from '@mw/components.js'

const PHASE_LABEL = { produced: '生产', stored: '存储', 'consume-attempt': '消费尝试' }
const STATUS_LABEL = { ok: '成功', success: '成功', failed: '失败', error: '失败', retry: '重试中', timeout: '超时' }
function statusChip(status) {
  const s = String(status ?? '').toLowerCase()
  const failed = s === 'failed' || s === 'error' || s === 'timeout'
  const warn = s === 'retry'
  const label = STATUS_LABEL[s] ?? (status || '未知')
  return `<span class="chip ${failed ? 'bad' : warn ? 'warn' : 'ok'}"><span class="dot"></span>${escapeHtml(label)}</span>`
}
function kvChips(detail) {
  const items = Object.entries(detail ?? {})
  if (!items.length) return ''
  return items.map(([k, v]) => {
    const text = v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v)
    return `<span class="chip">${escapeHtml(k)}=${escapeHtml(text.length > 60 ? text.slice(0, 60) + '…' : text)}</span>`
  }).join('')
}

export default {
  id: 'trace',

  render(root, ctx) {
    const { api } = ctx

    /* —— 检索条：Key / MsgId 二选一 —— */
    const mode = 'id'
    const input = el('input', {
      type: 'text', class: 'trace-target', 'aria-label': 'MsgId', autocomplete: 'off',
      onkeydown: (e) => { if (e.key === 'Enter') doQuery() }
    })
    const seg = el('span', { class: 'fld' }, 'MsgId')
    const queryBtn = el('button', { class: 'btn primary', onclick: doQuery }, '查询')
    const loading = el('div', { class: 'loading-bar', hidden: true })

    const search = el('div', { class: 'trace-search' }, [seg, input, queryBtn, helpDisclosure('查询范围', '此页按 MsgId 查询轨迹。按业务 Key 查找请前往「消息」。')])
    const wrap = el('div', { class: 'trace-wrap' })

    root.append(search, loading, wrap)
    renderEmpty('尚未查询')

    /* —— caps gate：trace 能力降级 —— */
    const g = gate(ctx.caps, 'trace')
    if (!g.enabled) {
      queryBtn.disabled = true
      input.disabled = true
      renderEmpty('消息轨迹不可用', g.reason)
    }

    /* —— 查询与渲染 —— */
    async function doQuery() {
      const value = input.value.trim()
      if (!value) { api.toast(mode === 'key' ? '请输入消息 Key' : '请输入 MsgId', 'warn'); return }
      loading.hidden = false
      try {
        const inputBody = mode === 'key' ? { key: value } : { messageId: value }
        const res = await api.mw('trace.message', inputBody)
        const trace = Array.isArray(res) ? res[0] : res
        renderTrace(trace)
      } catch (e) {
        api.toast(e.message, 'error')
        renderEmpty('查询失败，请稍后重试')
      } finally {
        loading.hidden = true
      }
    }

    function renderEmpty(title, hint) {
      wrap.replaceChildren(emptyState(title, { hint }))
    }

    function renderTrace(trace) {
      wrap.innerHTML = ''
      const steps = Array.isArray(trace?.steps) ? trace.steps : []
      if (!steps.length) { renderEmpty('未找到消息轨迹', '请确认 MsgId 正确，并检查 Broker 是否开启轨迹记录。'); return }

      // 头部摘要：key / messageId
      wrap.appendChild(el('div', { class: 'trace-summary' }, [
        el('strong', {}, '消息链路'),
        trace?.key ? el('span', { class: 'trace-summary-key' }, `Key: ${trace.key}`) : null,
        trace?.messageId ? el('span', { class: 'chip', title: trace.messageId }, shortId(trace.messageId)) : null,
        el('span', { class: 'trace-summary-count' }, `共 ${steps.length} 步`)
      ]))

      const timeline = el('div', { class: 'trace-timeline' })
      for (const step of steps) {
        const status = String(step.status ?? '').toLowerCase()
        const stateCls = ['failed', 'error', 'timeout'].includes(status) ? 'failed' : status === 'retry' ? 'retry' : 'ok'
        timeline.appendChild(el('div', { class: `trace-step ${stateCls}` }, [
          el('div', { class: 'rail' }, [el('div', { class: 'pt' }), el('div', { class: 'ln' })]),
          el('div', { class: 'card' }, [
            el('div', { class: 't1' }, [
              el('span', { class: 'trace-phase' }, PHASE_LABEL[step.phase] ?? step.phase ?? '未知阶段'),
              el('span', {}, step.actor || ''),
              el('span', { html: statusChip(step.status) }),
              el('span', { class: 'when' }, fmt.datetimeMs(step.timestamp))
            ]),
            step.costMs != null ? el('div', { class: 'trace-cost' }, `耗时 ${fmt.ms(step.costMs)}`) : null,
            ...(Object.keys(step.detail ?? {}).length ? [el('div', { class: 'kv', html: kvChips(step.detail) })] : [])
          ])
        ]))
      }
      wrap.appendChild(timeline)
    }

    function shortId(id) {
      const s = String(id ?? '')
      return s.length > 26 ? s.slice(0, 26) + '…' : s
    }
  },

  destroy() { /* 无定时器/订阅 */ }
}
