/**
 * filters.js — 消息页筛选条：目标输入 / 定位方式分段 / 分区 / 起点 / 匹配 / 条数 / 查询 / 开始监听 / 筛选折叠
 * doQuery 带代次（queryGeneration）防止旧响应覆盖新查询；分区列表按 topic 懒加载且带独立代次。
 * 目标输入挂 attachSuggestions（本地建议 + 驱动 completionProvider）。
 */
import { el, loadingBar } from '@mw/components.js'
import { attachSuggestions } from '@mw/editorAssist.js'
import { commands } from '@mw/commands.js'
import { namedSuggestions } from '@mw/completionRules.js'
import { descriptorOf } from '@mw/kinds.js'
import { MAX_ROWS, stampRids } from './state.js'
import { createFilterElements } from './templates.js'

/** 创建筛选条；root = 页面根（命令注册的键盘作用域），grid = simpleGrid 实例，viewer = createViewer 返回值 */
export function createFilters(s, { root, grid, viewer }) {
  const { api } = s.ctx
  const { conn, kind } = s

  const shortWindow = window.matchMedia('(max-height: 420px)')
  let optionsTouched = false
  const { filterBar, requestState, topicInput, seg, partsSel, offsetIn, timeIn, textIn, maxSel, queryButton, tailBtn, optionsButton, options } = createFilterElements(s, viewer.detailButton, shortWindow)
  const loading = loadingBar('读取消息')
  loading.hidden = true
  const setPending = pending => {
    s.queryPending = pending
    loading.hidden = !pending
    queryButton.disabled = pending
    tailBtn.disabled = pending || !!s.tail
  }
  topicInput.addEventListener('input', () => {
    s.partitionGeneration++
    if (s.partitioned && partsSel.options.length > 1) partsSel.replaceChildren(el('option', { value: 'all' }, '全部'))
    if (!s.queryPending) return
    s.queryGeneration++
    setPending(false)
    requestState.dataset.state = ''
    requestState.textContent = '查询目标已修改，请重新查询。'
  })
  topicInput.addEventListener('change', () => { if (s.partitioned) loadPartitions(topicInput.value.trim()) })
  s.modes.forEach((m, i) => seg.children[i].addEventListener('click', (e) => {
    s.locate = m
    seg.querySelectorAll('button').forEach(button => {
      const selected = button === e.currentTarget
      button.classList.toggle('on', selected)
      button.setAttribute('aria-pressed', String(selected))
    })
    syncLocate()
  }))
  queryButton.addEventListener('click', doQuery)
  tailBtn.addEventListener('click', () => s.startTail?.())
  optionsButton.addEventListener('click', () => {
    optionsTouched = true
    options.hidden = !options.hidden
    optionsButton.setAttribute('aria-expanded', String(!options.hidden))
  })
  const syncOptions = () => {
    if (optionsTouched) return
    options.hidden = s.ctx.mode === 'quick' || shortWindow.matches
    optionsButton.setAttribute('aria-expanded', String(!options.hidden))
  }
  shortWindow.addEventListener('change', syncOptions)
  const getPreferences = () => s.ctx.store.ui.productivity.completion
  const topicAssist = attachSuggestions(topicInput, { label: '消息目标建议', isActive: s.ctx.isActive, getPreferences, getItems: (value, caret) => namedSuggestions(value, caret, { names: s.topicNames, connection: conn, preferences: getPreferences() }), getProviderItems: (value, caret) => descriptorOf(kind)?.completionProvider ? api.completeName('topic', value, caret) : [] })

  /* —— 下拉 / 分区懒加载 —— */
  async function loadTopicOptions() {
    try {
      const res = await api.mw('topics.list', {})
      const list = Array.isArray(res) ? res : (res?.topics ?? res?.items ?? [])
      if (s.destroyed) return
      s.topicNames = []
      for (const t of list) {
        const name = typeof t === 'string' ? t : t?.name
        if (name) s.topicNames.push(name)
      }
    } catch (e) { if (!s.destroyed) { requestState.hidden = false; requestState.textContent = `目标列表暂不可用，可直接输入：${e.message}` } }
  }
  async function loadPartitions(topic) {
    const generation = ++s.partitionGeneration
    partsSel.innerHTML = ''
    partsSel.appendChild(el('option', { value: 'all' }, '全部'))
    if (!topic) return
    try {
      const res = await api.mw('topic.describe', { topic })
      if (s.destroyed || generation !== s.partitionGeneration) return
      const n = Number(res?.partitions ?? res?.topic?.partitions ?? res?.partitionCount ?? 0)
      for (let i = 0; i < n; i++) partsSel.appendChild(el('option', { value: String(i) }, String(i)))
    } catch { /* 分区信息缺失不阻塞查询，保持「全部」 */ }
  }

  function syncLocate() {
    offsetIn.parentElement.classList.toggle('mw-hidden', s.locate !== 'offset')
    timeIn.parentElement.classList.toggle('mw-hidden', s.locate !== 'timestamp')
    if (s.locate === 'key' || s.locate === 'id') {
      textIn.parentElement.classList.remove('mw-hidden')
      textIn.placeholder = s.locate === 'key' ? '匹配 Key' : 'MsgId'
    } else textIn.parentElement.classList.add('mw-hidden')
  }

  /* —— 查询 —— */
  let lastRead = ''
  async function doQuery() {
    if (s.destroyed || s.queryPending || s.tail) return
    const topic = topicInput.value.trim()
    if (!topic) { api.toast(`请先填写 ${s.label}`, 'warn'); return }
    const input = { topic, max: Number(maxSel.value), surface: s.ctx.mode }
    if (s.partitioned && partsSel.value !== 'all') input.partition = Number(partsSel.value)
    if (s.locate === 'offset') { input.from = 'offset'; input.offset = Number(offsetIn.value) || 0 }
    else if (s.locate === 'timestamp') {
      const ts = new Date(timeIn.value).getTime()
      if (!Number.isFinite(ts)) { api.toast('请选择起始时间', 'warn'); return }
      input.from = 'timestamp'; input.timestamp = ts
    } else if (s.locate === 'key') {
      if (!textIn.value.trim()) { api.toast('请输入匹配 Key', 'warn'); return }
      input.from = 'key'; input.key = textIn.value.trim()
    } else if (s.locate === 'id') {
      if (!textIn.value.trim()) { api.toast('请输入 MsgId', 'warn'); return }
      input.from = 'id'; input.messageId = textIn.value.trim()
    }
    const generation = ++s.queryGeneration
    setPending(true)
    requestState.hidden = false
    requestState.dataset.state = 'loading'
    requestState.textContent = `正在读取 ${topic}…`
    try {
      const res = await api.mw('messages.query', input)
      if (s.destroyed || generation !== s.queryGeneration) return
      const list = Array.isArray(res) ? res : (res?.messages ?? res?.items ?? [])
      lastRead = topic + ' · ' + new Date().toLocaleTimeString()
      s.rows = stampRids(list.slice(0, MAX_ROWS))
      grid.update(s.rows, '没有符合条件的消息')
      requestState.textContent = s.rows.length ? `${topic} · 已读取 ${s.rows.length} 条` : ''
      requestState.hidden = !s.rows.length
      requestState.dataset.state = 'complete'
      if (s.rows.length) { s.selected = s.rows[0]; grid.setSelected(s.rows[0].__rid); viewer.renderDetail(s.rows[0]) }
      else { s.selected = null; viewer.renderEmptyDetail() }
    } catch (e) {
      if (s.destroyed || generation !== s.queryGeneration) return
      requestState.textContent = `读取失败：${e.message}。可重新拉取。`
      if (lastRead) requestState.textContent += '上次读取 ' + lastRead
      requestState.dataset.state = 'error'
    } finally { if (generation === s.queryGeneration) setPending(false) }
  }

  const removeQueryCommand = commands.register('mw.queryMessages', { element: root, isActive: () => !s.destroyed && !s.queryPending && !s.tail && s.ctx.isActive(), run: doQuery })

  s.locate = s.modes[0] ?? null
  syncLocate()
  loadTopicOptions()

  return {
    filterBar, requestState, loading, topicInput, queryButton, tailBtn, textIn,
    topicAssist, removeQueryCommand, syncOptions, shortWindow, doQuery, loadPartitions
  }
}
