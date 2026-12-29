/** 发消息工具：kind 特有字段从驱动 sendFields 描述符渲染，payload 可格式化预览，Mod+Enter 快捷发送 */
import { el, runner, fieldRow, helpDisclosure, payloadHighlight } from '@mw/components.js'
import { attachJsonEditor, attachSuggestions } from '@mw/editorAssist.js'
import { commands, displayShortcut } from '@mw/commands.js'
import { rankSuggestions } from '@mw/completionMatch.js'
import { namedSuggestions } from '@mw/completionRules.js'
import { checkDelivery } from '@mw/protocol.js'
import { descriptorOf, sendFieldsOf, presentationOf, topicLabelOf } from '@mw/kinds.js'

const headerNames = ['content-type', 'content-encoding', 'correlation-id', 'traceparent', 'tracestate']
const headerValues = new Map([
  ['content-type', ['application/json', 'text/plain', 'application/octet-stream']],
  ['content-encoding', ['gzip', 'br', 'deflate', 'identity']]
])

export default {
  id: 'publish',

  render(root, ctx) {
    const { api, conn } = ctx
    const kind = conn.kind
    const sendFields = sendFieldsOf(kind)
    const topicWord = topicLabelOf(kind)
    const showHeaders = presentationOf(kind).publishHeaders !== false
    const getPreferences = () => ctx.store.ui.productivity.completion
    const completeName = field => (value, caret) => descriptorOf(kind)?.completionProvider ? api.completeName(field, value, caret) : []

    /* 目标和路由提示共用当前连接的目标列表。 */
    let topicNames = []
    const assistants = new Set()
    let sending = false
    const topicIn = el('input', { type: 'text', 'aria-label': '发布目标', 'aria-required': 'true', placeholder: '如 order-events', autocomplete: 'off' })

    /* —— 描述符驱动的 kind 特有字段控件（key → { field, get }） —— */
    const specControls = {}
    const specRows = []
    let pendingHalf = null
    for (const spec of sendFields) {
      let control
      let getValue
      if (spec.type === 'select') {
        control = el('select', {}, (spec.options ?? []).map(o => el('option', { value: o.value }, o.label)))
        if (spec.default !== undefined) control.value = String(spec.default)
        getValue = () => (/^-?\d+(\.\d+)?$/.test(control.value) ? Number(control.value) : control.value)
      } else if (spec.type === 'switch') {
        const enabled = spec.default === true || spec.default === 'true'
        control = el('button', { type: 'button', class: `switch ${enabled ? 'on' : ''}`, role: 'switch', 'aria-checked': String(enabled), onclick: () => {
          control.setAttribute('aria-checked', String(control.classList.toggle('on')))
        } })
        getValue = () => control.classList.contains('on')
      } else if (spec.type === 'number') {
        control = el('input', { type: 'number', placeholder: spec.placeholder ?? '', autocomplete: 'off', ...(spec.min !== undefined ? { min: String(spec.min) } : {}) })
        getValue = () => (control.value === '' ? undefined : Number(control.value))
      } else {
        control = el('input', { type: 'text', placeholder: spec.placeholder ?? '', autocomplete: 'off' })
        getValue = () => control.value.trim() || undefined
      }
      if (spec.key === 'routingKey' && spec.type === 'text') {
        assistants.add(attachSuggestions(control, {
          label: spec.label, isActive: ctx.isActive, getPreferences,
          getItems: (value, caret) => {
            if (!getPreferences().builtins) return []
            const destinations = new Set([topicIn.value.trim(), ...topicNames])
            const items = [...destinations].filter(Boolean).map(name => ({
              label: name, detail: name === topicIn.value.trim() ? '当前发布目标' : '当前连接', text: name, from: 0, to: value.length
            }))
            return rankSuggestions(items, value.slice(0, caret))
          }
        }))
      }
      specControls[spec.key] = getValue
      const row = fieldRow(spec.label, control)
      if (!spec.half) {
        if (pendingHalf) specRows.push(pendingHalf)
        pendingHalf = null
        specRows.push(row)
      } else if (pendingHalf) {
        specRows.push(el('div', { class: 'form-cols' }, [pendingHalf, row]))
        pendingHalf = null
      } else pendingHalf = row
    }
    if (pendingHalf) specRows.push(pendingHalf)

    /* —— headers KV 行编辑器（mqtt 无 headers 通道则隐藏） —— */
    const kvBody = el('div', { class: 'publish-header-fields' })
    function addKvRow(k = '', v = '') {
      const ki = el('input', { type: 'text', 'aria-label': '消息头名称', placeholder: '名称', autocomplete: 'off', value: k })
      const vi = el('input', { type: 'text', 'aria-label': '消息头值', placeholder: '值', autocomplete: 'off', value: v })
      const row = el('div', { class: 'publish-header-row' }, [
        ki, vi,
        el('button', {
          class: 'btn ghost sm', 'aria-label': '删除此行', title: '删除此行',
          onclick: () => {
            for (const assistant of [nameAssist, valueAssist]) {
              assistant.destroy()
              assistants.delete(assistant)
            }
            row.remove()
          }
        }, '✕')
      ])
      kvBody.appendChild(row)
      const nameAssist = attachSuggestions(ki, {
        label: '消息头名称建议', isActive: ctx.isActive, getPreferences, getProviderItems: completeName('header'),
        getItems: (value, caret) => namedSuggestions(value, caret, {
          kind: 'header', names: headerNames, connection: conn, preferences: getPreferences()
        })
      })
      const valueAssist = attachSuggestions(vi, {
        label: '消息头值建议', isActive: ctx.isActive, getPreferences,
        getItems: (value, caret) => {
          const header = ki.value.trim().toLowerCase()
          if (!getPreferences().builtins || !headerValues.has(header)) return []
          const items = headerValues.get(header).map(text => ({ label: text, detail: header, text, from: 0, to: value.length }))
          return rankSuggestions(items, value.slice(0, caret))
        }
      })
      assistants.add(nameAssist)
      assistants.add(valueAssist)
    }
    if (showHeaders) addKvRow()

    /* —— payload：编辑 / 预览双态 —— */
    const payloadIn = el('textarea', {
      class: 'payload-editor', 'aria-label': '消息内容', spellcheck: 'false'
    })
    const payloadPreview = el('div', { class: 'payload-pane payload-preview', hidden: true, tabindex: '0', 'aria-label': '消息内容预览' })
    const editorStatus = el('div', { class: 'editor-status', role: 'status' })
    const jsonEditor = attachJsonEditor(payloadIn, editorStatus, { getPreferences, connection: conn, isActive: ctx.isActive })
    assistants.add(jsonEditor)
    const completeButton = el('button', { class: 'btn sm', onclick: () => {
      payloadIn.focus()
      jsonEditor.show()
    } }, '补全')
    const jsonFormatBtn = el('button', { class: 'btn sm', title: displayShortcut(commands.shortcut('mw.formatJson')), onclick: () => jsonEditor.format() }, '格式化')
    let previewing = false
    const formatBtn = el('button', {
      class: 'btn',
      onclick: () => {
        // 切换预览态：先尝试格式化回填，非法 JSON 时给出预览（原文着色）
        const raw = payloadIn.value
        completeButton.hidden = !previewing
        if (!previewing) {
          let text = raw
          try { text = JSON.stringify(JSON.parse(raw), null, 2) } catch { /* 纯文本原样预览 */ }
          payloadPreview.innerHTML = payloadHighlight(text) || '<span class="mw-muted">（空）</span>'
          payloadIn.hidden = true
          payloadPreview.hidden = false
          formatBtn.textContent = '继续编辑'
          previewing = true
        } else {
          payloadIn.hidden = false
          payloadPreview.hidden = true
          formatBtn.textContent = '预览'
          previewing = false
        }
      }
    }, '预览')

    /* —— kind 自适应字段组（sendFields 描述符 + headers/payload 统一段） —— */
    const shortcutHint = el('p')
    const form = el('div', { class: 'publish-form' }, [
      fieldRow([`${topicWord} `, el('span', { class: 'req', 'aria-hidden': 'true' }, '*')], topicIn),
      ...specRows,
      showHeaders ? el('details', { class: 'publish-headers' }, [el('summary', {}, '消息头（可选）'), el('div', { class: 'form-row' }, [
        kvBody, el('button', { class: 'btn ghost sm', onclick: () => addKvRow() }, '添加一项')
      ])]) : null,
      el('div', { class: 'publish-editor-toolbar' }, [
        el('span', {}, '消息内容'),
        completeButton, jsonFormatBtn, formatBtn
      ]),
      payloadIn,
      payloadPreview, editorStatus,
      helpDisclosure('发布说明', [
        ...sendFields.filter(spec => spec.tip).map(spec => el('p', {}, [`${spec.label}：`, spec.tip])),
        el('p', {}, '消息内容支持 JSON 和纯文本，发送后保留表单。'), shortcutHint
      ])
    ])

    const sendBtn = el('button', { class: 'btn primary write', onclick: doSend }, '发送消息')
    const hint = el('span', { class: 'publish-status', role: 'status' }, conn.readOnly || ctx.mode === 'quick' ? '只读，不能发送' : '')
    const foot = el('div', { class: 'toolbar publish-footer' }, [
      hint,
      sendBtn
    ])

    root.append(form, foot)
    assistants.add(attachSuggestions(topicIn, { label: '发布目标建议', isActive: ctx.isActive, getPreferences, getItems: (value, caret) => namedSuggestions(value, caret, { names: topicNames, connection: conn, preferences: getPreferences() }), getProviderItems: completeName('topic') }))

    /* —— Topic 候选懒加载 —— */
    api.mw('topics.list', {}).then((res) => {
      const list = Array.isArray(res) ? res : (res?.topics ?? res?.items ?? [])
      for (const t of list) {
        const name = typeof t === 'string' ? t : t?.name
        if (name) topicNames.push(name)
      }
    }).catch(() => { /* 候选缺失不阻塞手输 */ })

    /* —— 发送 —— */
    function collectHeaders() {
      const headers = {}
      for (const row of kvBody.children) {
        const inputs = row.querySelectorAll('input')
        if (inputs.length < 2) continue
        const k = inputs[0].value.trim(), v = inputs[1].value
        if (k) headers[k] = v
      }
      return Object.keys(headers).length ? headers : undefined
    }
    async function doSend() {
      if (sending || !ctx.isActive()) return
      if (conn.readOnly || ctx.mode === 'quick') { api.toast('只读连接（或 quick 模式）禁止发送', 'error'); return }
      if (previewing) formatBtn.click() // 回到编辑态，确保 payloadIn 最新
      const topic = topicIn.value.trim()
      if (!topic) { api.toast(`请填写 ${topicWord}`, 'warn'); topicIn.focus(); return }
      const input = { topic, payload: payloadIn.value, ...(showHeaders ? { headers: collectHeaders() } : {}) }
      // kind 特有字段（sendFields 描述符 key 与 MwMessageSendInput 同名）
      for (const [key, getValue] of Object.entries(specControls)) {
        const value = getValue()
        if (value !== undefined && value !== false) input[key] = value
      }
      sending = true
      sendBtn.disabled = true
      hint.dataset.state = ''
      hint.replaceChildren(runner(), `正在发送到 ${topic}…`)
      try {
        const res = await api.mw('messages.send', input)
        checkDelivery(res)
        api.toast(res?.detail || '发送成功', 'success')
        hint.textContent = res?.detail || `已发送到 ${topic} · 内容已保留`
        // 连发测试场景：成功后不清空表单
      } catch (e) {
        hint.textContent = `发送失败：${e.message}`
        hint.dataset.state = 'error'
      } finally {
        sending = false
        sendBtn.disabled = false
      }
    }

    const removeSend = commands.register('mw.send', { element: root, isActive: () => ctx.isActive() && !conn.readOnly && ctx.mode !== 'quick', run: doSend })
    const removePreview = commands.register('mw.preview', { element: root, isActive: ctx.isActive, run: () => formatBtn.click() })
    const updateShortcuts = () => {
      completeButton.title = displayShortcut(commands.shortcut('mw.complete'))
      jsonFormatBtn.title = displayShortcut(commands.shortcut('mw.formatJson'))
      const sendShortcut = commands.shortcut('mw.send')
      shortcutHint.hidden = !sendShortcut || conn.readOnly || ctx.mode === 'quick'
      shortcutHint.textContent = sendShortcut ? `${displayShortcut(sendShortcut)} 发送，Enter 换行。` : ''
    }
    updateShortcuts()
    document.addEventListener('mw-productivity-changed', updateShortcuts)
    this.__unbind = () => { removeSend(); removePreview(); document.removeEventListener('mw-productivity-changed', updateShortcuts); assistants.forEach(assistant => assistant.destroy()) }
  },

  destroy() {
    this.__unbind?.()
  }
}
