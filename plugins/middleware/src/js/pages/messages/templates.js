/**
 * templates.js — 消息筛选条、详情面板、重发表单和监听条的视图结构与文本模板。
 */
import { fmt, el, chip, fieldRow, helpDisclosure, payloadHighlight, escapeHtml } from '@mw/components.js'
import { MODE_LABEL } from '@mw/constants.js'

import { localInputValue, short } from './state.js'

export function createViewerElements() {
  const detailButton = el('button', { class: 'btn ghost sm', disabled: true, 'aria-label': '查看消息', 'aria-expanded': 'false' }, '查看消息')

  const copyBtn = el('button', { class: 'btn sm' }, '复制')
  const resendBtn = el('button', { class: 'btn sm write' }, '重发…')
  const metaDiv = el('div', { class: 'meta' })
  const payloadPane = el('div', { class: 'payload-pane' })
  const detailBody = el('div', { class: 'msg-detail-body', role: 'region', 'aria-label': '消息内容', tabindex: '0' }, [metaDiv, payloadPane])
  const closeButton = el('button', { class: 'btn ghost sm', 'aria-label': '返回列表' }, '返回列表')
  const viewer = el('aside', { class: 'msg-viewer', hidden: true }, [
    el('div', { class: 'vh' }, ['消息详情', el('span', { class: 'grow' }), copyBtn, resendBtn, closeButton]),
    detailBody
  ])

  return { viewer, detailButton, copyBtn, resendBtn, closeButton, metaDiv, payloadPane, detailBody }
}

export function renderMessageDetail({ metaDiv, payloadPane, detailBody }, m) {
  metaDiv.innerHTML = ''
  const row = (k, vHtml) => { metaDiv.insertAdjacentHTML('beforeend', `<span class="k">${escapeHtml(k)}</span><span class="v">${vHtml}</span>`) }
  row('topic / partition', escapeHtml(String(m.topic ?? '—')) + (m.partition != null ? ` / ${escapeHtml(String(m.partition))}` : ''))
  if (m.offset != null) row('offset', escapeHtml(fmt.num(m.offset)))
  if (m.messageId != null) row('messageId', escapeHtml(short(m.messageId, 64)))
  row('timestamp', escapeHtml(fmt.datetimeMs(m.timestamp)))
  if (m.key != null && m.key !== '') row('key', escapeHtml(String(m.key)))
  if (m.redelivered != null) row('redelivered', m.redelivered ? '是' : '否')
  if (m.payloadBytes != null) row('大小', escapeHtml(fmt.bytes(m.payloadBytes)))
  const kvChips = (obj) => Object.entries(obj ?? {}).map(([k, v]) => chip(`${k}=${short(v, 36)}`, '', `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)).join('') || '—'
  row('headers', kvChips(m.headers))
  row('properties', kvChips(m.properties))
  for (const [k, v] of Object.entries(m.extras ?? {})) row(k, escapeHtml(short(v, 80)))
  payloadPane.innerHTML = payloadHighlight(m.payload)
  detailBody.scrollTop = 0
  payloadPane.scrollLeft = 0
}


export function createResendElements(dlg, m, label, routesToQueue) {
  const topicIn = el('input', { type: 'text', value: String(m.topic ?? ''), autocomplete: 'off' })
  const routingKey = routesToQueue ? el('input', { type: 'text', autocomplete: 'off' }) : null
  const bodyRows = [fieldRow(`目标 ${label}`, topicIn)]
  if (routingKey) bodyRows.push(fieldRow('Routing Key', routingKey))
  const payloadIn = el('textarea', { rows: '8' })
  payloadIn.value = String(m.payload ?? '')
  bodyRows.push(fieldRow('消息内容', payloadIn))
  if (routingKey) bodyRows.push(helpDisclosure('投递规则', 'Routing Key 留空时，经默认交换机按目标队列名投递。'))
  dlg.body.append(...bodyRows)

  const bar = dlg.footer?.firstElementChild ?? dlg.footer
  const cancel = el('button', { class: 'btn' }, '取消')
  const ok = el('button', { class: 'btn accent write' }, '确认重发')
  return { topicIn, routingKey, payloadIn, bar, cancel, ok }
}

export function createFilterElements(s, detailButton, shortWindow) {
  const requestState = el('div', { class: 'request-status', role: 'status', hidden: true })
  const topicInput = el('input', {
    type: 'text', 'aria-label': '消息查询目标', placeholder: `${s.label}，可手输`, autocomplete: 'off'
  })
  const seg = s.modes.length
    ? el('div', { class: 'seg', role: 'group', 'aria-label': '定位方式' }, s.modes.map((m, i) => el('button', {
      type: 'button', 'aria-pressed': String(i === 0),
      class: i === 0 ? 'on' : '',

    }, MODE_LABEL[m] ?? m)))
    : null
  const partsSel = el('select', {}, [el('option', { value: 'all' }, '全部')])
  const offsetIn = el('input', { type: 'number', value: '0', class: 'mw-query-offset' })
  const timeIn = el('input', { type: 'datetime-local', value: localInputValue(Date.now() - 15 * 60 * 1000), class: 'mw-query-time' })
  const textIn = el('input', { type: 'text', placeholder: '匹配 Key', class: 'mw-query-match', autocomplete: 'off' })
  const maxSel = el('select', {}, ['50', '100', '200'].map((n) => el('option', { value: n }, n)))
  const queryButton = el('button', { class: 'btn primary' }, '拉取')
  const tailBtn = el('button', { class: 'btn ghost query-tail' }, '开始监听')

  const optionsButton = el('button', { class: 'btn ghost sm', 'aria-expanded': String(s.ctx.mode !== 'quick' && !shortWindow.matches) }, '筛选')
  const options = el('div', { class: 'query-options', hidden: s.ctx.mode === 'quick' || shortWindow.matches }, [
    seg,
    ...(s.partitioned ? [el('label', { class: 'fld' }, ['分区 ', partsSel])] : []),
    el('label', { class: 'fld' }, ['起点 ', offsetIn]),
    el('label', { class: 'fld' }, ['起点 ', timeIn]),
    el('label', { class: 'fld' }, ['匹配 ', textIn]),
    el('label', { class: 'fld' }, ['条数 ', maxSel]), tailBtn
  ])
  const filterBar = el('div', { class: 'filter-bar query-toolbar' }, [
    el('div', { class: 'query-primary' }, [
      el('label', { class: 'fld query-target' }, [`${s.label} `, topicInput]),
      queryButton, optionsButton, detailButton,
      s.presentation.messageHint ? helpDisclosure('读取范围', s.presentation.messageHint) : null
    ]), options
  ])

  return { filterBar, requestState, topicInput, seg, partsSel, offsetIn, timeIn, textIn, maxSel, queryButton, tailBtn, optionsButton, options }
}

export function createLiveElements() {
  const liveInfo = el('span', { class: 'info' }, '')
  const pauseBtn = el('button', { class: 'btn ghost sm' }, '暂停')
  const clearBtn = el('button', { class: 'btn ghost sm' }, '清空')
  const stopBtn = el('button', { class: 'btn danger sm' }, '停止监听')
  const liveBar = el('div', { class: 'live-bar mw-hidden' }, [
    el('span', { class: 'live-dot' }),
    el('span', { class: 'live-tag' }, '监听中'),
    liveInfo,
    pauseBtn,
    clearBtn,
    stopBtn
  ])

  return { liveBar, liveInfo, pauseBtn, clearBtn, stopBtn }
}

export function liveInfoTemplate(topic, count) {
  return `正在实时监听 <b>${escapeHtml(topic)}</b> · 已接收 ${fmt.num(count)} 条`
}
