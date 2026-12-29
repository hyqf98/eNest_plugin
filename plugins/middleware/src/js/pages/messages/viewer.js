/**
 * viewer.js — 消息详情面板（.msg-viewer）：元信息网格 / payload 高亮 / 复制 / 重发弹窗 / 行右键菜单
 * setDetailVisible 控制面板显隐并同步「详情」按钮的 aria-expanded；重发为写操作，只读连接 / quick 模式直接拒绝。
 */
import { infoDialog, showContextMenu } from '@mw/components.js'
import { checkDelivery } from '@mw/protocol.js'

import { createResendElements, createViewerElements, renderMessageDetail } from './templates.js'

/** 创建详情面板；返回 { viewer, detailButton, renderDetail, renderEmptyDetail, setDetailVisible, openResend, showMsgMenu } */
export function createViewer(s) {
  const { api } = s.ctx
  const elements = createViewerElements()
  const { viewer, detailButton, metaDiv, payloadPane, copyBtn, resendBtn, closeButton } = elements
  resendBtn.hidden = s.conn.readOnly || s.ctx.mode === 'quick'
  detailButton.addEventListener('click', () => setDetailVisible(viewer.hidden))
  async function copyMessage({ __rid, ...message }) {
    if (await api.copy(JSON.stringify(message, null, 2))) api.toast('已复制消息全文 JSON', 'success')
  }
  copyBtn.addEventListener('click', () => s.selected && copyMessage(s.selected))
  resendBtn.addEventListener('click', () => s.selected && openResend(s.selected))
  closeButton.addEventListener('click', () => { setDetailVisible(false); detailButton.focus() })

  /* —— 详情面板 —— */
  function setDetailVisible(visible) {
    viewer.hidden = !visible
    detailButton.setAttribute('aria-expanded', String(visible))
    detailButton.textContent = visible ? '收起详情' : '查看消息'
    detailButton.setAttribute('aria-label', detailButton.textContent)
  }
  function renderEmptyDetail() {
    s.selected = null
    detailButton.disabled = true
    setDetailVisible(false)
    metaDiv.replaceChildren()
    payloadPane.replaceChildren()
  }
  function renderDetail(m) {
    detailButton.disabled = false
    renderMessageDetail(elements, m)
  }

  /* —— 右键菜单（复制 / 重发入口冗余）—— */
  function showMsgMenu(e, m) {
    showContextMenu(e.clientX, e.clientY, [
      { label: '⧉ 复制全文 JSON', onClick: () => copyMessage(m) },
      ...(resendBtn.hidden ? [] : [{ label: '↪ 重发…', onClick: () => openResend(m) }])
    ])
  }

  /* —— 重发弹窗（写操作：readOnly / quick 直接拒绝）—— */
  function openResend(m) {
    if (s.conn.readOnly || s.ctx.mode === 'quick') { api.toast('只读连接（或 quick 模式）禁止重发', 'error'); return }
    const dlg = infoDialog({ title: '重发消息', width: 560 })
    const { topicIn, routingKey, payloadIn, bar, cancel, ok } = createResendElements(dlg, m, s.label, s.routesToQueue)
    cancel.addEventListener('click', () => dlg.close())
    ok.addEventListener('click', async () => {
        const target = topicIn.value.trim()
        if (!target) { api.toast('请填写目标', 'warn'); return }
        ok.disabled = true
        try {
          const { __rid, ...message } = m
          const input = { message: { ...message, payload: payloadIn.value }, targetTopic: target }
          if (routingKey) input.routingKey = routingKey.value.trim()
          const result = await api.mw('messages.resend', input)
          checkDelivery(result)
          api.toast(result?.detail || `已重发到 ${input.routingKey || target}`, 'success')
          dlg.close()
        } catch (e) { api.toast(e.message, 'error'); ok.disabled = false }
    })
    bar.append(cancel, ok)
  }

  return { viewer, detailButton, renderDetail, renderEmptyDetail, setDetailVisible, openResend, showMsgMenu }
}
