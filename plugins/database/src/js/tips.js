/**
 * tips — 浮动提示（position:fixed 挂 body，避免被 overflow/边框裁切）
 * 兼容 title / aria-label / data-tip；鼠标悬停与键盘焦点均显示。
 */
let tipEl = null
let hideTimer = null
// 展开箭头不弹提示：箭头方向已经说明用途，再弹一个「展开 xx」只是打扰
const tooltipExcluded = '.monaco-editor, .sql-editor, [data-dialog-close], .nav-disclosure, [data-toggle]'
function isTruncated(element) {
  const label = element.matches('[data-truncate], .wb-tab-title, .nav-connection-name, .nav-object-label')
    ? element
    : element.querySelector('.wb-tab-title, .nav-connection-name, .nav-object-label')
  if (!label) return false
  // 单行省略：可滚动宽度大于可视宽度才算截断。
  return label.scrollWidth - label.clientWidth > 1
}

function hasIconOnly(element) {
  return !(element.textContent || '').trim()
}

function needsTip(element) {
  if (element.matches('[data-tip-full], [data-tip-always]')) return true
  if (hasIconOnly(element)) return true
  return isTruncated(element)
}

function ensureTipEl() {
  if (tipEl && document.body.contains(tipEl)) return tipEl
  tipEl = document.createElement('div')
  tipEl.className = 'enest-float-tip'
  tipEl.setAttribute('role', 'tooltip')
  document.body.appendChild(tipEl)
  return tipEl
}

function tipText(el) {
  return (
    el.getAttribute('data-tip') ||
    el.getAttribute('title') ||
    el.getAttribute('aria-label') ||
    ''
  ).trim()
}

function placeTip(el, text) {
  const tip = ensureTipEl()
  tip.textContent = text
  const rect = el.getBoundingClientRect()
  const tw = tip.offsetWidth
  const th = tip.offsetHeight
  const vw = window.innerWidth
  const vh = window.innerHeight
  const gap = 6
  // 默认上方；放不下再下方；再夹到视口内
  let left = rect.left + rect.width / 2 - tw / 2
  let top = rect.top - th - gap
  if (top < 4) top = rect.bottom + gap
  if (top + th > vh - 4) top = Math.max(4, vh - th - 4)
  if (left < 4) left = 4
  if (left + tw > vw - 4) left = Math.max(4, vw - tw - 4)
  tip.style.left = Math.round(left) + 'px'
  tip.style.top = Math.round(top) + 'px'
  tip.style.opacity = '1'
}

function hideTip() {
  if (!tipEl) return
  tipEl.style.opacity = '0'
}

function dismissTip() {
  clearTimeout(hideTimer)
  hideTip()
}

function applyTip(el) {
  if (!el || el.nodeType !== 1) return
  if (el.closest(tooltipExcluded)) { el.removeAttribute('data-tip'); return }
  const text = tipText(el)
  if (text) el.setAttribute('data-tip', text)
}

function scanTips(root) {
  const scope = root || document
  scope
    .querySelectorAll(
      'button, [role="button"], .rail-btn, .icon-btn, .fab, .fab-execute, .fab-more, .btn.icon, .tab-x, [title], [data-tip]'
    )
    .forEach(applyTip)
}

function onOver(ev) {
  if (ev.target?.closest?.(tooltipExcluded)) { dismissTip(); return }
  const el = ev.target?.closest?.('[data-tip], button[title], [role="button"][title]')
  if (!el || !document.contains(el)) { dismissTip(); return }
  const text = tipText(el)
  if (!text) { dismissTip(); return }
  // 名称完整可见时不再弹提示；只有图标按钮或被截断的文字才需要。
  if (!needsTip(el)) {
    // 自定义提示不弹时，原生 title 也不能漏出来；移开后恢复，供辅助技术读取。
    if (el.hasAttribute('title') && !el.hasAttribute('data-orig-title')) {
      el.setAttribute('data-orig-title', el.getAttribute('title'))
      el.removeAttribute('title')
    }
    dismissTip()
    return
  }
  clearTimeout(hideTimer)
  hideTimer = setTimeout(() => {
    if (el.isConnected && (!document.querySelector('dialog:modal') || el.closest('dialog:modal'))) placeTip(el, text)
  }, 40)
  // 避免原生 title 气泡叠在一起
  if (el.hasAttribute('title') && el.getAttribute('title') === text) {
    el.setAttribute('data-orig-title', text)
    el.removeAttribute('title')
  }
}

function onOut(ev) {
  const el = ev.target?.closest?.('[data-tip], button, [role="button"]')
  if (el && el.hasAttribute('data-orig-title')) {
    el.setAttribute('title', el.getAttribute('data-orig-title'))
    el.removeAttribute('data-orig-title')
  }
  clearTimeout(hideTimer)
  hideTimer = setTimeout(hideTip, 60)
}

export function bindIconTips() {
  scanTips(document)
  document.addEventListener('mouseover', onOver, true)
  document.addEventListener('mouseout', onOut, true)
  document.addEventListener('focusin', (ev) => {
    const el = ev.target
    if (el && el.matches?.('[data-tip], button[title]')) onOver({ target: el })
  })
  document.addEventListener('focusout', onOut, true)
  document.addEventListener('scroll', dismissTip, true)
  window.addEventListener('resize', dismissTip)
  const obs = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'attributes' && m.target instanceof Element) {
        if (m.attributeName === 'open') {
          if (m.target.matches('dialog')) dismissTip()
        } else {
          applyTip(m.target)
        }
      } else if (m.type === 'childList') {
        m.addedNodes.forEach((n) => {
          if (n.nodeType !== 1) return
          if (n.matches?.('dialog[open], .modal-mask') || n.querySelector?.('dialog[open], .modal-mask')) dismissTip()
          scanTips(n)
        })
      }
    }
  })
  obs.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['title', 'aria-label', 'open']
  })
  return () => {
    obs.disconnect()
    document.removeEventListener('mouseover', onOver, true)
    document.removeEventListener('mouseout', onOut, true)
    document.removeEventListener('scroll', dismissTip, true)
    window.removeEventListener('resize', dismissTip)
    dismissTip()
  }
}
