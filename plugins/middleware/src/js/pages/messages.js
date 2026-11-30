/** 消息浏览器：过滤查询 / 详情面板 / 重发 / 实时监听（视觉基准 = design/concept.html 页面 ③） */
import { fmt, el, chip, simpleGrid, infoDialog, fieldRow, helpDisclosure, payloadHighlight, escapeHtml, showContextMenu } from '@mw/components.js'
import { attachSuggestions } from '@mw/editorAssist.js'
import { commands } from '@mw/commands.js'
import { namedSuggestions } from '@mw/completionRules.js'
import { normalizeQueryMode } from '@mw/protocol.js'
import { descriptorOf, presentationOf, topicLabelOf } from '@mw/kinds.js'

const MODE_LABEL = { offset: '按 Offset', timestamp: '按时间', key: '按 Key', id: '按 MsgId' }
const MAX_ROWS = 200 // quick 模式数据钳制上限，同时是监听缓冲上限

function short(value, n = 40) {
  const s = value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value)
  return s.length > n ? s.slice(0, n) + '…' : s
}
function preview80(m) {
  const flat = String(m.payload ?? '').replace(/\s+/g, ' ').trim()
  return flat.length > 80 ? flat.slice(0, 80) + '…' : flat
}
function localInputValue(ts) {
  const d = new Date(ts)
  const p = (x) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

export default {
  id: 'messages',

  render(root, ctx) {
    const { api, conn } = ctx
    const kind = conn.kind
    const presentation = presentationOf(kind)
    const label = topicLabelOf(kind)
    const partitioned = ctx.caps?.partitions?.state === 'available' && presentation.topicForm === 'partitioned'
    const routesToQueue = presentation.publishModel === 'queue-route'
    const modes = (ctx.queryModes ?? descriptorOf(kind)?.messageQueryModes ?? []).map(normalizeQueryMode)
    let locate = modes[0] ?? null
    let rows = []
    let selected = null
    let destroyed = false
    let queryGeneration = 0
    let queryPending = false
    let partitionGeneration = 0
    let topicNames = []
    let tail = null // { tailId, unsub, paused, count }

    /* —— LIVE 条（未监听时隐藏）—— */
    const liveInfo = el('span', { class: 'info' }, '')
    const pauseBtn = el('button', { class: 'btn ghost sm', onclick: togglePause }, '暂停')
    const liveBar = el('div', { class: 'live-bar', style: 'display:none' }, [
      el('span', { class: 'live-dot' }),
      el('span', { class: 'live-tag' }, '监听中'),
      liveInfo,
      pauseBtn,
      el('button', { class: 'btn ghost sm', onclick: () => { rows = []; grid.update([]); } }, '清空'),
      el('button', { class: 'btn danger sm', onclick: () => stopTail(true) }, '停止监听')
    ])

    /* —— 过滤栏 —— */
    const requestState = el('div', { class: 'request-status', role: 'status', hidden: true })
    const topicInput = el('input', {
      type: 'text', 'aria-label': '消息查询目标', placeholder: `${label}，可手输`, autocomplete: 'off',
      onchange: () => { if (partitioned) loadPartitions(topicInput.value.trim()) }
    })
    const seg = modes.length
      ? el('div', { class: 'seg', role: 'group', 'aria-label': '定位方式' }, modes.map((m, i) => el('button', {
          type: 'button', 'aria-pressed': String(i === 0),
          class: i === 0 ? 'on' : '',
          onclick: (e) => {
            locate = m
            seg.querySelectorAll('button').forEach(button => {
              const selected = button === e.currentTarget
              button.classList.toggle('on', selected)
              button.setAttribute('aria-pressed', String(selected))
            })
            syncLocate()
          }
        }, MODE_LABEL[m] ?? m)))
      : null
    const partsSel = el('select', {}, [el('option', { value: 'all' }, '全部')])
    const offsetIn = el('input', { type: 'number', value: '0', style: 'width:96px' })
    const timeIn = el('input', { type: 'datetime-local', value: localInputValue(Date.now() - 15 * 60 * 1000), style: 'width:194px' })
    const textIn = el('input', { type: 'text', placeholder: '匹配 Key', style: 'width:150px', autocomplete: 'off' })
    const maxSel = el('select', {}, ['50', '100', '200'].map((n) => el('option', { value: n }, n)))
    const queryButton = el('button', { class: 'btn primary', onclick: doQuery }, '查询')
    const tailBtn = el('button', { class: 'btn ghost query-tail', onclick: startTail }, '开始监听')

    const shortWindow = window.matchMedia('(max-height: 420px)')
    let optionsTouched = false
    const detailButton = el('button', { class: 'btn ghost sm', disabled: true, 'aria-label': '显示消息详情', 'aria-expanded': 'false', onclick: () => setDetailVisible(viewer.hidden) }, '详情')
    const optionsButton = el('button', { class: 'btn ghost sm', 'aria-expanded': String(ctx.mode !== 'quick' && !shortWindow.matches), onclick: () => {
      optionsTouched = true
      options.hidden = !options.hidden
      optionsButton.setAttribute('aria-expanded', String(!options.hidden))
    } }, '筛选')
    const options = el('div', { class: 'query-options', hidden: ctx.mode === 'quick' || shortWindow.matches }, [
      seg,
      ...(partitioned ? [el('label', { class: 'fld' }, ['分区 ', partsSel])] : []),
      el('label', { class: 'fld' }, ['起点 ', offsetIn]),
      el('label', { class: 'fld' }, ['起点 ', timeIn]),
      el('label', { class: 'fld' }, ['匹配 ', textIn]),
      el('label', { class: 'fld' }, ['条数 ', maxSel]), tailBtn
    ])
    const syncOptions = () => {
      if (optionsTouched) return
      options.hidden = ctx.mode === 'quick' || shortWindow.matches
      optionsButton.setAttribute('aria-expanded', String(!options.hidden))
    }
    shortWindow.addEventListener('change', syncOptions)
    const filterBar = el('div', { class: 'filter-bar query-toolbar' }, [
      el('div', { class: 'query-primary' }, [
        el('label', { class: 'fld query-target' }, [`${label} `, topicInput]),
        queryButton, optionsButton, detailButton,
        presentation.messageHint ? helpDisclosure('读取范围', presentation.messageHint) : null
      ]), options
    ])

    /* —— 左表 + 右详情 —— */
    const columns = [
      { key: 'offset', title: 'OFFSET', num: true, width: '96px', render: (m) => m.offset != null ? fmt.num(m.offset) : escapeHtml(short(m.messageId ?? '—', 18)) },
      { title: '时间', mono: true, width: '175px', render: (m) => escapeHtml(fmt.datetimeMs(m.timestamp)) },
      { key: 'key', title: 'Key', mono: true, width: '140px', render: (m) => escapeHtml(short(m.key ?? '', 16)) },
      { key: 'payload', title: '内容预览', mono: true, width: '320px', render: (m) => escapeHtml(preview80(m)) }
    ]
    const grid = simpleGrid({
      columns,
      rowKey: (m) => m.__rid,
      onRowClick: (m) => { selected = m; renderDetail(m); setDetailVisible(true) },
      onRowCtx: (e, m) => {
        selected = m; renderDetail(m)
        showMsgMenu(e, m)
      },
      emptyText: '尚未查询'
    })
    const tablePane = el('div', { class: 'msg-table' }, [grid.root])

    const copyBtn = el('button', { class: 'btn sm', onclick: () => {
      if (!selected) return
      api.copy(JSON.stringify(selected, null, 2)).then(() => api.toast('已复制消息全文 JSON', 'success'), () => api.toast('复制失败', 'error'))
    } }, '复制')
    const resendBtn = el('button', { class: 'btn sm write', onclick: () => selected && openResend(selected) }, '重发…')
    const metaDiv = el('div', { class: 'meta' })
    const payloadPane = el('div', { class: 'payload-pane' })
    const detailBody = el('div', { class: 'msg-detail-body', role: 'region', 'aria-label': '消息内容', tabindex: '0' }, [metaDiv, payloadPane])
    const viewer = el('aside', { class: 'msg-viewer', hidden: true }, [
      el('div', { class: 'vh' }, ['消息详情', el('span', { class: 'grow' }), copyBtn, resendBtn, el('button', { class: 'btn ghost sm', 'aria-label': '关闭消息详情', onclick: () => { setDetailVisible(false); detailButton.focus() } }, '×')]),
      detailBody
    ])

    const loading = el('div', { class: 'loading-bar', style: 'display:none' })
    root.append(liveBar, filterBar, requestState, loading, el('div', { class: 'msg-split' }, [tablePane, viewer]))
    const getPreferences = () => ctx.store.ui.productivity.completion
    const topicAssist = attachSuggestions(topicInput, { label: '消息目标建议', isActive: ctx.isActive, getPreferences, getItems: (value, caret) => namedSuggestions(value, caret, { names: topicNames, connection: conn, preferences: getPreferences() }), getProviderItems: (value, caret) => descriptorOf(kind)?.completionProvider ? api.completeName('topic', value, caret) : [] })
    const removeQueryCommand = commands.register('mw.queryMessages', { element: root, isActive: () => !destroyed && !queryPending && ctx.isActive(), run: doQuery })
    api.session.get('messages.topic').then(topic => { if (topic && !destroyed) { topicInput.value = topic; if (partitioned) loadPartitions(topic) } })
    renderEmptyDetail()
    syncLocate()

    /* —— 下拉 / 分区懒加载 —— */
    loadTopicOptions()
    async function loadTopicOptions() {
      try {
        const res = await api.mw('topics.list', {})
        const list = Array.isArray(res) ? res : (res?.topics ?? res?.items ?? [])
        if (destroyed) return
        topicNames = []
        for (const t of list) {
          const name = typeof t === 'string' ? t : t?.name
          if (name) topicNames.push(name)
        }
      } catch (e) { if (!destroyed) { requestState.hidden = false; requestState.textContent = `目标列表暂不可用，可直接输入：${e.message}` } }
    }
    async function loadPartitions(topic) {
      const generation = ++partitionGeneration
      partsSel.innerHTML = ''
      partsSel.appendChild(el('option', { value: 'all' }, '全部'))
      if (!topic) return
      try {
        const res = await api.mw('topic.describe', { topic })
        if (destroyed || generation !== partitionGeneration) return
        const n = Number(res?.partitions ?? res?.topic?.partitions ?? res?.partitionCount ?? 0)
        for (let i = 0; i < n; i++) partsSel.appendChild(el('option', { value: String(i) }, String(i)))
      } catch { /* 分区信息缺失不阻塞查询，保持「全部」 */ }
    }

    function syncLocate() {
      offsetIn.parentElement.style.display = locate === 'offset' ? '' : 'none'
      timeIn.parentElement.style.display = locate === 'timestamp' ? '' : 'none'
      if (locate === 'key' || locate === 'id') {
        textIn.parentElement.style.display = ''
        textIn.placeholder = locate === 'key' ? '匹配 Key' : 'MsgId'
      } else textIn.parentElement.style.display = 'none'
    }

    /* —— 查询 —— */
    async function doQuery() {
      if (destroyed || queryPending) return
      const topic = topicInput.value.trim()
      if (!topic) { api.toast(`请先填写 ${label}`, 'warn'); return }
      const input = { topic, max: Number(maxSel.value), surface: ctx.mode }
      if (partitioned && partsSel.value !== 'all') input.partition = Number(partsSel.value)
      if (locate === 'offset') { input.from = 'offset'; input.offset = Number(offsetIn.value) || 0 }
      else if (locate === 'timestamp') {
        const ts = new Date(timeIn.value).getTime()
        if (!Number.isFinite(ts)) { api.toast('请选择起始时间', 'warn'); return }
        input.from = 'timestamp'; input.timestamp = ts
      } else if (locate === 'key') {
        if (!textIn.value.trim()) { api.toast('请输入匹配 Key', 'warn'); return }
        input.from = 'key'; input.key = textIn.value.trim()
      } else if (locate === 'id') {
        if (!textIn.value.trim()) { api.toast('请输入 MsgId', 'warn'); return }
        input.from = 'id'; input.messageId = textIn.value.trim()
      }
      const generation = ++queryGeneration
      queryPending = true
      loading.style.display = ''
      queryButton.disabled = true
      requestState.hidden = false
      requestState.dataset.state = 'loading'
      requestState.textContent = `正在读取 ${topic}…`
      try {
        const res = await api.mw('messages.query', input)
        if (destroyed || generation !== queryGeneration) return
        const list = Array.isArray(res) ? res : (res?.messages ?? res?.items ?? [])
        rows = list.slice(0, MAX_ROWS)
        stampRids(rows)
        grid.update(rows, '没有符合条件的消息')
        requestState.textContent = rows.length ? `已读取 ${rows.length} 条` : ''
        requestState.hidden = !rows.length
        requestState.dataset.state = 'complete'
        if (rows.length) { selected = rows[0]; grid.setSelected(rows[0].__rid); renderDetail(rows[0]) }
        else { selected = null; renderEmptyDetail() }
      } catch (e) {
        if (destroyed || generation !== queryGeneration) return
        requestState.textContent = `读取失败：${e.message}。已有结果已保留，可重新查询。`
        requestState.dataset.state = 'error'
      } finally { if (generation === queryGeneration) { queryPending = false; loading.style.display = 'none'; queryButton.disabled = false } }
    }
    function stampRids(list) {
      list.forEach((m, i) => { m.__rid = `${m.messageId ?? ''}|${m.offset ?? ''}|${m.timestamp ?? ''}|${i}` })
    }

    /* —— 详情面板 —— */
    function setDetailVisible(visible) {
      viewer.hidden = !visible
      detailButton.setAttribute('aria-expanded', String(visible))
    }
    function renderEmptyDetail() {
      selected = null
      detailButton.disabled = true
      setDetailVisible(false)
      metaDiv.replaceChildren()
      payloadPane.replaceChildren()
    }
    function renderDetail(m) {
      detailButton.disabled = false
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

    /* —— 右键菜单（复制 / 重发入口冗余）—— */
    function showMsgMenu(e, m) {
      showContextMenu(e.clientX, e.clientY, [
        { label: '⧉ 复制全文 JSON', onClick: () => api.copy(JSON.stringify(m, null, 2)).then(() => api.toast('已复制', 'success'), () => {}) },
        { label: '↪ 重发…', onClick: () => openResend(m) }
      ])
    }

    /* —— 重发弹窗（写操作：readOnly / quick 直接拒绝）—— */
    function openResend(m) {
      if (conn.readOnly || ctx.mode === 'quick') { api.toast('只读连接（或 quick 模式）禁止重发', 'error'); return }
      const dlg = infoDialog({ title: '重发消息', width: 560 })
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
      const cancel = el('button', { class: 'btn', onclick: () => dlg.close() }, '取消')
      const ok = el('button', {
        class: 'btn accent write',
        onclick: async () => {
          const target = topicIn.value.trim()
          if (!target) { api.toast('请填写目标', 'warn'); return }
          ok.disabled = true
          try {
            const input = { message: { ...m, payload: payloadIn.value }, targetTopic: target }
            if (routingKey) input.routingKey = routingKey.value.trim()
            await api.mw('messages.resend', input)
            api.toast(`已重发到 ${target}`, 'success')
            dlg.close()
          } catch (e) { api.toast(e.message, 'error'); ok.disabled = false }
        }
      }, '确认重发')
      bar.append(cancel, ok)
    }

    /* —— 实时监听 —— */
    async function startTail() {
      if (tail) return
      const topic = topicInput.value.trim()
      if (!topic) { api.toast(`请先填写 ${label}`, 'warn'); return }
      const tailId = `tail-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      // 订阅必须先于 tail.start 建立，否则早期事件丢失
      const unsub = api.onMwData((data) => {
        if (!tail || data?.sessionKey !== ctx.sessionKey || data?.tailId !== tailId) return
        onTailMessage(data.message)
      })
      tail = { tailId, unsub, paused: false, count: 0, topic }
      const currentTail = tail
      tailBtn.disabled = true
      try {
        const filter = (locate === 'key' && textIn.value.trim()) ? textIn.value.trim() : undefined
        await api.mw('tail.start', { sessionKey: ctx.sessionKey, tailId, topic, filter })
        if (destroyed || tail !== currentTail) { await api.mw('tail.stop', { tailId }).catch(() => {}); return }
        liveBar.style.display = ''
        tailBtn.disabled = true
        updateLiveInfo(topic)
      } catch (e) {
        unsub(); if (tail === currentTail) tail = null
        tailBtn.disabled = false
        if (!destroyed) { requestState.hidden = false; requestState.textContent = `监听失败：${e.message}`; requestState.dataset.state = 'error' }
      }
    }
    function onTailMessage(m) {
      if (!m) return
      tail.count++
      rows.unshift(m)
      if (rows.length > MAX_ROWS) rows.length = MAX_ROWS
      stampRids(rows)
      if (!tail.paused) grid.update(rows) // 暂停=只停渲染不清流
      updateLiveInfo(tail.topic)
    }
    function updateLiveInfo(topic) {
      liveInfo.innerHTML = `正在实时监听 <b>${escapeHtml(topic)}</b> · 已接收 ${fmt.num(tail.count)} 条`
    }
    function togglePause() {
      if (!tail) return
      tail.paused = !tail.paused
      pauseBtn.textContent = tail.paused ? '继续' : '暂停'
      if (!tail.paused) grid.update(rows)
    }
    async function stopTail(callStop) {
      if (!tail) return
      const { tailId, unsub } = tail
      tail = null
      unsub()
      liveBar.style.display = 'none'
      tailBtn.disabled = false
      pauseBtn.textContent = '暂停'
      if (callStop) {
        try { await api.mw('tail.stop', { sessionKey: ctx.sessionKey, tailId }) } catch { /* 会话可能已关闭 */ }
      }
    }

    this.__stop = () => { destroyed = true; queryGeneration++; partitionGeneration++; removeQueryCommand(); topicAssist.destroy(); shortWindow.removeEventListener('change', syncOptions); return stopTail(true) }
  },

  destroy() {
    this.__stop?.()            // tail.stop（会话已关时静默）+ 取消订阅 + 清空 live 状态
  }
}
