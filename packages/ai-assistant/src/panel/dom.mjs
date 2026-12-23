/**
 * dom.mjs — AI 助手面板的 DOM 视图构建（只组装节点，不绑定事件或读取业务状态）：
 * aside 容器 / 头部（标题、最近会话钮）/ 消息区 / 输入区（连接 chip、模型座、发送/停止钮）。
 * 由 panel/index.mjs 调用一次，返回全部节点引用。
 */
import { SESSIONS_ICON, CONNECTION_ICON, STOP_ICON, SEND_ICON } from './icons.mjs'
import { getOptions } from '../assistant.mjs'

export function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

export { esc } from './markup.mjs'

export function buildPanelDom() {
// 面板的无障碍名称与输入框示例：插件可经 createAiAssistant({ copy }) 覆盖，没给就是数据库的默认文案
const copy = getOptions().copy || {}
/* 面板 */
const panel = el('aside', 'dbai-panel dbai-docked')
panel.id = 'database-ai-panel'
panel.hidden = true
panel.setAttribute('role', 'complementary')
panel.setAttribute('aria-label', copy.panelLabel || 'AI 数据库助手')

const header = el('header', 'dbai-header')
const headRow = el('div', 'dbai-head-row')

const titleBtn = el('button', 'dbai-title')
titleBtn.type = 'button'
titleBtn.title = '点击重命名会话'

const sessionsBtn = el('button', 'dbai-sessions-btn')
sessionsBtn.type = 'button'
sessionsBtn.title = '最近会话'
sessionsBtn.setAttribute('aria-label', sessionsBtn.title)
sessionsBtn.setAttribute('aria-expanded', 'false')
sessionsBtn.innerHTML = SESSIONS_ICON

const connectionChip = el('button', 'dbai-conn-chip dbai-connection-trigger')
connectionChip.type = 'button'
const connectionLabel = el('span', 'dbai-conn-label')
connectionChip.innerHTML = CONNECTION_ICON
connectionChip.append(connectionLabel)

headRow.append(titleBtn, sessionsBtn)
// 停靠态：关闭由工具窗口标题栏负责，面板内部不再放 ×
header.append(headRow)

const body = el('div', 'dbai-body')

const composer = el('form', 'dbai-composer')
const composerCard = el('div', 'dbai-composer-card')
const contextRow = el('div', 'dbai-composer-tools dbai-context-row')
contextRow.hidden = true
const contextList = el('div', 'dbai-context-list')
const contextDetails = el('div', 'dbai-context-details')
contextDetails.hidden = true
contextRow.append(contextList, contextDetails)
const input = el('textarea', 'dbai-input')
input.rows = 1
input.placeholder = copy.placeholder || '问点什么，例如：这个库有哪些表？'
input.setAttribute('aria-label', 'AI 助手输入')

const toolRow = el('div', 'dbai-composer-tools')
const toolsRight = el('div', 'dbai-tools-right')
const modelSeat = el('div', 'dbai-model-seat')

const stopBtn = el('button', 'dbai-stop')
stopBtn.type = 'button'
stopBtn.title = '停止生成'
stopBtn.setAttribute('aria-label', stopBtn.title)
stopBtn.innerHTML = STOP_ICON
stopBtn.hidden = true
const sendBtn = el('button', 'dbai-send')
sendBtn.type = 'submit'
sendBtn.disabled = true
sendBtn.title = '发送'
sendBtn.setAttribute('aria-label', '发送')
sendBtn.innerHTML = SEND_ICON

toolsRight.append(modelSeat, stopBtn, sendBtn)
toolRow.append(connectionChip, toolsRight)
composerCard.append(contextRow, input, toolRow)
composer.append(composerCard)

panel.append(header, body, composer)


  return {
    panel, titleBtn, sessionsBtn, connectionChip, connectionLabel, body, composer, input,
    contextRow, contextList, contextDetails, modelSeat, stopBtn, sendBtn
  }
}
