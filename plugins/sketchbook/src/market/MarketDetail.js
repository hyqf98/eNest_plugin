/** 插件档案采用双页布局。上层独立滚动，进入和返回都等待宿主确认路由。 */
import { h } from '../../lib/dom.js'
import { icon } from '../../lib/icons.js'
import { doodle, tape } from '../../lib/sketchPrimitives.js'
import { avatar, formatBytes, safeShots } from './catalogMedia.js'

/** 只把行内标记转成文本节点和强调，图片统一在宿主提供的截图栏展示。 */
function inlineText(text) {
  return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g).map((part, index) => {
    if (index % 2 === 0) return part
    if (part.startsWith('**')) return h('strong', null, part.slice(2, -2))
    return h('code', null, part.slice(1, -1))
  })
}

function readmeBlocks(text, name) {
  const lines = String(text || '').split(/\r?\n/)
  const out = []
  let list = null
  let code = null
  let paragraph = null
  const flush = () => {
    if (!paragraph) return
    out.push(h('p', null, inlineText(paragraph.join(' '))))
    paragraph = null
  }
  for (let line of lines) {
    if (line.startsWith('```')) {
      flush(); list = null
      if (code) { out.push(h('pre', null, h('code', null, code.join('\n')))); code = null }
      else code = []
      continue
    }
    if (code) { code.push(line); continue }
    line = line.replace(/!\[[^\[\]]*\]\([^()]+\)/g, '').replace(/\[([^\[\]]+)\]\([^()]+\)/g, '$1')
    const heading = /^(#{1,3})\s+(.*)$/.exec(line)
    if (heading) {
      flush(); list = null
      const title = heading[2].trim()
      if (out.length === 0 && title === name) continue
      out.push(h(`h${heading[1].length}`, null, inlineText(title)))
      continue
    }
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line)
    if (bullet) {
      flush()
      if (!list) { list = h('ul'); out.push(list) }
      list.appendChild(h('li', null, inlineText(bullet[1])))
      continue
    }
    if (!line.trim()) { flush(); list = null; continue }
    list = null
    // 连续普通文本行属于同一段（CommonMark 软换行），不能每行断成新段
    if (paragraph) paragraph.push(line.trim())
    else paragraph = [line.trim()]
  }
  flush()
  if (code) out.push(h('pre', null, h('code', null, code.join('\n'))))
  return out
}

/** 按原比例纵向排版，单张加载失败时继续展示其余截图。 */
function screenshotSheet(detail, shots) {
  const gallery = h('section', { class: 'sk-shot-sheet', 'aria-label': '界面截图' })
  const list = h('div', { class: 'sk-shots' })
  for (const [index, src] of shots.entries()) {
    const image = h('img', { src, alt: detail.name + ' 界面截图 ' + (index + 1), loading: 'lazy', draggable: false })
    const shot = h('figure', { class: 'sk-shot' }, image)
    image.addEventListener('error', () => {
      shot.remove()
      if (!list.childElementCount) gallery.remove()
    }, { once: true })
    list.append(shot)
  }
  gallery.append(h('h2', null, '界面截图'), list)
  return gallery
}

export function createMarketDetail(controller, root, page, restoreFocus) {
  let modal
  let closing = false
  let disposed = false
  let returnFocus
  let lastDetailKey = ''

  function detailView(state) {
    const detail = state.detail
    const page = h('div', { class: 'sk-detail' })
    if (state.notice) page.appendChild(h('div', { class: 'sk-notice', role: 'status' }, state.notice))

    if (!detail) {
      if (state.detailStatus !== 'error') {
        page.appendChild(h('div', { class: 'pk-loading-state', role: 'status' }, '正在读取插件详情…'))
        return page
      }
      const retry = h('button', { type: 'button', class: 'sk-btn' }, '重试读取')
      retry.addEventListener('click', () => void controller.navigate({ ...state.route }))
      page.appendChild(h('div', { class: 'sk-empty', role: 'alert' },
        doodle('star', 22), h('strong', null, '详情暂时无法读取'),
        h('span', null, '可以重试，或合上这一页返回目录。'), retry))
      return page
    }

    const launching = state.launching.has(detail.pluginId)
    const portrait = avatar(detail)
    portrait.classList.toggle('enest-launching', launching)
    const busy = state.busy.has(detail.pluginId) || launching
    const disabled = detail.installed && detail.enabled === false
    const shots = safeShots(detail)

    const actionButton = (label, className, onClick, isDisabled = false) => {
      const button = h('button', {
        type: 'button', class: `sk-btn ${className}`.trim(), disabled: isDisabled || busy,
        'aria-busy': String(busy), dataset: { actionDisabled: String(Boolean(isDisabled)) },
      }, label)
      button.addEventListener('click', onClick)
      return button
    }
    const actions = h('div', { class: 'sk-detail-actions' })
    if (!detail.installed) {
      actions.appendChild(actionButton([icon('download', 14), '安装插件'], 'sk-btn--primary',
        () => void controller.manage({ type: 'installPlugin', pluginId: detail.pluginId }, detail.pluginId)))
    } else {
      actions.appendChild(actionButton([icon('spark', 14), disabled ? '已停用' : '打开插件'], 'sk-btn--primary',
        () => void controller.openPlugin(detail.pluginId), disabled))
      if (detail.latestVersion && detail.latestVersion !== detail.version) {
        actions.appendChild(actionButton([icon('download', 14), `更新到 ${detail.latestVersion}`], '',
          () => void controller.manage({ type: 'updatePlugin', pluginId: detail.pluginId }, detail.pluginId)))
      }
      actions.appendChild(actionButton(disabled ? '启用' : '停用', 'sk-btn--quiet',
        () => void controller.manage({ type: 'setPluginEnabled', pluginId: detail.pluginId, enabled: disabled }, detail.pluginId)))
      actions.appendChild(actionButton([icon('trash', 15), '卸载'], 'sk-btn--quiet sk-btn--danger',
        () => void controller.manage({ type: 'uninstallPlugin', pluginId: detail.pluginId }, detail.pluginId)))
    }

    page.appendChild(h('header', { class: 'sk-detail-hero' },
      portrait,
      h('div', { class: 'sk-detail-title' },
        h('h1', null, detail.name),
        h('p', null, detail.description || ''),
        h('div', { class: 'sk-detail-meta' },
          detail.author ? h('span', null, '作者 ', h('b', null, detail.author)) : null,
          detail.version ? h('span', null, '版本 ', h('b', null, detail.version)) : null,
          detail.latestVersion && detail.latestVersion !== detail.version
            ? h('span', null, '最新 ', h('b', null, detail.latestVersion)) : null,
          detail.category ? h('span', null, '分类 ', h('b', null, detail.category)) : null,
          formatBytes(detail.packageSize) ? h('span', null, '包大小 ', h('b', null, formatBytes(detail.packageSize))) : null,
          detail.installs && detail.installs !== 'dev' ? h('span', null, '安装量 ', h('b', null, detail.installs)) : null)),
      actions))

    const shotsBody = shots.length ? screenshotSheet(detail, shots) : null
    const readmeStatus = (title, hint) => h('div', { class: 'sk-empty', role: 'status' },
      doodle('star', 22), h('strong', null, title), hint && h('span', null, hint))
    let readmeBody
    if (state.readme?.status === 'loading') readmeBody = h('div', { class: 'pk-loading-state', role: 'status' }, '正在读取说明…')
    else if (state.readme?.status === 'error') readmeBody = readmeStatus('说明暂时无法读取', '可以稍后重新打开详情。')
    else if (state.readme?.status === 'empty') readmeBody = readmeStatus('暂无说明')
    else if (state.readme?.status === 'ok') readmeBody = h('div', { class: 'sk-readme' }, readmeBlocks(state.readme.text, detail.name))
    else readmeBody = null

    page.appendChild(h('div', { class: 'sk-detail-body' }, shotsBody,
      h('section', { class: 'sk-panel', 'aria-label': '插件说明' }, h('h2', null, '插件说明'), readmeBody)))
    return page
  }

  const focusables = container => [...container.querySelectorAll('button:not(:disabled), input:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])')]
    .filter(node => !node.hidden && node.getClientRects().length > 0)

  async function requestClose() {
    if (!modal || closing || disposed) return
    closing = true
    // 只请求宿主导航，不在本地假造 route；ACK 返回前仍保留模态约束。
    await controller.navigate({ page: 'catalog' })
    closing = false
  }

  function closeDetail(restore = true) {
    if (!modal) return
    const current = modal
    modal = null
    current.events.abort()
    if (current.dialog.open) current.dialog.close()
    current.dialog.remove()
    page.inert = false
    page.removeAttribute('aria-hidden')
    root.classList.remove('has-detail')
    if (restore) restoreFocus(returnFocus?.node, returnFocus?.key)
    returnFocus = null
    lastDetailKey = ''
    closing = false
  }

  function updateDetail(state) {
    if (state.route.page !== 'detail') { closeDetail(); return }
    if (!modal) {
      const active = document.activeElement
      returnFocus = { node: active instanceof HTMLElement && page.contains(active) ? active : page, key: active?.dataset?.focusKey }
      const dialog = h('dialog', { class: 'sk-modal', 'aria-labelledby': 'sk-detail-label' })
      const close = h('button', { type: 'button', class: 'sk-round', 'aria-label': '关闭插件详情', autofocus: true }, icon('close', 18))
      const body = h('div', { class: 'sk-modal-body', tabIndex: 0, 'aria-label': '插件详情内容' })
      const label = h('h2', { id: 'sk-detail-label' }, '插件详情')
      const events = new AbortController()
      const options = { signal: events.signal }
      dialog.append(h('div', { class: 'sk-archive' }, tape({ left: 54, tilt: -3 }),
        h('header', { class: 'sk-modal-bar' }, icon('book', 19), label, close), body))
      modal = { dialog, close, body, label, events, pluginId: null }
      close.addEventListener('click', requestClose, options)
      dialog.addEventListener('cancel', event => { event.preventDefault(); void requestClose() }, options)
      // dialog 本身是全视口透明遮罩，只有从空白区域按下并抬起才关闭。
      let backdropDown = false
      dialog.addEventListener('pointerdown', event => { backdropDown = event.target === dialog }, options)
      dialog.addEventListener('click', event => {
        if (event.target === dialog && backdropDown) void requestClose()
        backdropDown = false
      }, options)
      dialog.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); void requestClose(); return }
        if (event.key !== 'Tab') return
        const targets = focusables(dialog)
        const first = targets[0] ?? close
        const last = targets[targets.length - 1] ?? close
        if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
          event.preventDefault(); last.focus({ preventScroll: true })
        } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
          event.preventDefault(); first.focus({ preventScroll: true })
        }
      }, options)
      document.addEventListener('focusin', event => {
        if (modal?.dialog === dialog && !dialog.contains(event.target)) close.focus({ preventScroll: true })
      }, options)
      root.appendChild(dialog)
      root.classList.add('has-detail')
      // showModal 同步加入 top layer；隐藏预热无需等 visible/rAF，不参与 ACK 屏障。
      dialog.showModal()
      page.inert = true
      page.setAttribute('aria-hidden', 'true')
      close.focus({ preventScroll: true })
    }
    // 只改启动图标和操作按钮，保留正文、截图和焦点节点。
    const launching = state.launching.has(state.route.pluginId)
    modal.body.querySelector('.sk-detail-hero .sk-avatar')?.classList.toggle('enest-launching', launching)
    const busy = state.busy.has(state.route.pluginId) || launching
    for (const button of modal.body.querySelectorAll('.sk-detail-actions button')) {
      button.disabled = button.dataset.actionDisabled === 'true' || busy
      button.setAttribute('aria-busy', String(busy))
    }
    const key = JSON.stringify([state.route.pluginId, state.detailStatus, state.detail, state.readme, state.notice])
    if (key === lastDetailKey) return
    lastDetailKey = key
    const { body, dialog, close, label } = modal
    const samePlugin = modal.pluginId === state.route.pluginId
    const top = samePlugin ? body.scrollTop : 0
    const active = body.contains(document.activeElement) ? document.activeElement : null
    const actionIndex = active ? [...body.querySelectorAll('button')].indexOf(active) : -1
    label.textContent = '插件详情'
    body.setAttribute('aria-busy', String(state.detailStatus === 'loading'))
    body.replaceChildren(detailView(state))
    body.scrollTop = top
    modal.pluginId = state.route.pluginId
    if (active) ([...body.querySelectorAll('button')][actionIndex] ?? close).focus({ preventScroll: true })
    if (!dialog.contains(document.activeElement)) close.focus({ preventScroll: true })
  }

  return {
    update: updateDetail,
    get open() { return Boolean(modal) },
    dispose() {
      disposed = true
      closeDetail(false)
    },
  }
}
